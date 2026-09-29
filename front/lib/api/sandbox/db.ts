import config from "@app/lib/api/config";
import { getPodStateBasePath } from "@app/lib/api/files/mount_path";
import type { SandboxImage } from "@app/lib/api/sandbox/image/sandbox_image";
import {
  recordPodStateHealth,
  traceSandboxStartupPhase,
} from "@app/lib/api/sandbox/instrumentation";
import {
  buildLitestreamAwsConfigContent,
  buildLitestreamAwsConfigStageCommand,
  buildLitestreamConfigStageCommand,
  buildLitestreamCredsStageCommand,
  buildLitestreamS3ConfigYaml,
  buildLitestreamStagingDirCommand,
  buildS3ReplicaUrl,
  getPodStatePrefix,
  isValidPodDatabaseName,
  LITESTREAM_AWS_CONFIG_PATH,
  LITESTREAM_PROFILE_NAME,
  mergeReplicaDatabaseNames,
  parseS3ReplicaDatabaseNames,
} from "@app/lib/api/sandbox/pod_state_s3";
import { SandboxNotFoundError } from "@app/lib/api/sandbox/provider";
import {
  type RootCommand,
  type RootCommandArg,
  rootCommand,
} from "@app/lib/api/sandbox/root_command";
import { buildCredentialProcessJson } from "@app/lib/api/sandbox/s3/staging";
import {
  buildSandboxMountRoleSessionName,
  getSandboxStorageMountRoleArn,
  mintSandboxMountSession,
} from "@app/lib/api/sandbox/s3/token";
import type { Authenticator } from "@app/lib/auth";
import { getPrivateUploadBucket } from "@app/lib/file_storage";
import fileStorageConfig from "@app/lib/file_storage/config";
import type { SandboxResource } from "@app/lib/resources/sandbox_resource";
import type { SpaceResource } from "@app/lib/resources/space_resource";
import logger from "@app/logger/logger";
import { concurrentExecutor } from "@app/temporal/workflow_utils";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";

/**
 * Pod state runtime plumbing: SQLite databases under /pod-state/databases,
 * continuously replicated by a litestream daemon (running as dust-state).
 *
 * TWO replica arms, discriminated by the sandbox image's `s3_pod_state`
 * capability (E5, #25) — never by `s3fuse`, which 1.11.0 already carried
 * while pod-state still rode GCS:
 *
 *  - GCS arm (capability absent): the daemon replicates to a gcsfuse-mounted
 *    GCS prefix at /pod-state/replica (static /etc/litestream.yml baked at
 *    image build). Unchanged behavior, byte-for-byte.
 *  - S3 arm (capability present): front stages the litestream session
 *    (credential_process shared-config under /run/dust-litestream-state) and
 *    rewrites /etc/litestream.yml with the NATIVE s3 replica — no FUSE mount
 *    in the durability path (the E0 held-write-fd lesson: a litestream
 *    writing through a FUSE replica loses buffered data when the daemon's
 *    session dies mid-pause; the SDK-direct driver removes the mount from
 *    that class entirely).
 *
 * The daemon runs litestream's directory watcher over /pod-state/databases:
 * databases created at any point — including publish-time `dsbx db
 * reconcile` — are discovered and replicated automatically within seconds.
 * Replica subdirectories are named by database FILENAME:
 * {replica}/{db}.db/ltx/... (identical layout on both arms).
 *
 * Lifecycle:
 *  - Cold start (`setupPodStateOnColdStart`, after the mounts): stage session
 *    + config (S3 arm), restore each replicated database (temp file + PRAGMA
 *    quick_check + atomic rename), then start the litestream systemd unit —
 *    strictly in that order, so the watcher never manages files mid-restore
 *    or writes to an unmounted replica dir / a missing config.
 *  - Pre-sleep (`ensurePodStateHealthOnSleep`, before the provider pause):
 *    verify the replica is reachable (FUSE statfs on the GCS arm; the fresh
 *    mint+restart IS the reachability proof on the S3 arm), then `litestream
 *    sync -wait` each database so every committed WAL frame is in the replica
 *    store before the VM can be destroyed. On failure the sandbox is NOT
 *    paused; the daemon is restarted and a failure metric is emitted.
 *  - Wake (`ensurePodStateOnWake`, S3 arm only): the Firecracker snapshot
 *    preserves the daemon, but its credentials are whatever the environment
 *    held pre-pause — aws-sdk-go-v2 env/shared-config credentials are static
 *    for the process lifetime (the E0 in-daemon-refresh lesson, now for the
 *    Go SDK). So after the mount refresh re-stages sessions, the daemon is
 *    RESTARTED to re-read the freshly staged credentials. Failure is
 *    non-fatal: the pre-sleep flush re-mints and re-restarts, and its
 *    don't-pause gate is what actually protects durability.
 */

export const POD_STATE_DATABASES_DIR = "/pod-state/databases";
export const POD_STATE_REPLICA_DIR = "/pod-state/replica";
/** In-sandbox mount point of the state replica gcsfuse mount. */
export const POD_STATE_REPLICA_MOUNT_POINT = POD_STATE_REPLICA_DIR;
/** System user running the litestream daemon and owning the replica mount. */
export const POD_STATE_USER = "dust-state";

const LITESTREAM_BIN = "/opt/bin/litestream";
const LITESTREAM_UNIT_NAME = "litestream";
// Short by necessity: unix socket paths are capped around 104 chars. Created
// by the unit's RuntimeDirectory=litestream as dust-state; enabled by
// /etc/litestream.yml (the GCS arm's baked config, or the S3 arm's
// front-staged one — both declare this same socket path).
const LITESTREAM_SOCKET_PATH = "/run/litestream/litestream.sock";

const RUNUSER_BIN = "/usr/sbin/runuser";
const SYSTEMCTL_BIN = "/usr/bin/systemctl";
const SQLITE3_BIN = "/usr/bin/sqlite3";
const FIND_BIN = "/usr/bin/find";
const STAT_BIN = "/usr/bin/stat";
const MV_BIN = "/usr/bin/mv";
const RM_BIN = "/usr/bin/rm";
const CHMOD_BIN = "/usr/bin/chmod";
const HEAD_BIN = "/usr/bin/head";
const TEST_BIN = "/usr/bin/test";

// First 15 bytes of every SQLite file ("SQLite format 3" — the trailing NUL of
// the 16-byte magic is dropped so it survives stdout transport).
const SQLITE_HEADER_MAGIC = "SQLite format 3";

// FUSE_SUPER_MAGIC, as printed by `stat -f -c %t` (hex, no 0x prefix).
// If you are wondering, it is a value in a enum used by statf libc to flag different filesystems (ext2,3,4, fuse etc.)
// https://man7.org/linux/man-pages/man2/statfs.2.html
const FUSE_STATFS_MAGIC_HEX = "65735546";

// The pre-sleep sync runs inside the reaper's per-batch budget, so every exec
// is tightly bounded.
const SYNC_WAIT_TIMEOUT_SECONDS = 10;
const SYNC_EXEC_TIMEOUT_MS = 15_000;
// Cheap probes and file operations stay tightly bounded.
const PROBE_EXEC_TIMEOUT_MS = 10_000;
// Cold-start restore may pull a large snapshot + LTX chain through gcsfuse.
const RESTORE_EXEC_TIMEOUT_MS = 120_000;

// The database-name allowlist is defined once in pod_state_s3.ts (deriving
// from the canonical in @app/types/api/sandbox_functions); re-exported here
// for the parser tests and any GCS-arm consumer.
export { isValidPodDatabaseName };

/**
 * Parse `find <replica-dir> -mindepth 1 -maxdepth 1 -type d` output into
 * database names. The directory watcher names replica subdirectories by
 * database FILENAME (`{db}.db/`), so the `.db` suffix is stripped before
 * validation. Non-conforming entries are dropped (see the name regex).
 */
export function parseReplicaDatabaseNames(findOutput: string): string[] {
  return parseFindBasenames(findOutput)
    .filter((name) => name.endsWith(".db"))
    .map((name) => name.slice(0, -".db".length))
    .filter(isValidPodDatabaseName)
    .sort();
}

/**
 * Parse `find <databases-dir> -mindepth 1 -maxdepth 1 -type f -name '*.db'`
 * output into database names.
 */
export function parseLiveDatabaseNames(findOutput: string): string[] {
  return parseFindBasenames(findOutput)
    .filter((name) => name.endsWith(".db"))
    .map((name) => name.slice(0, -".db".length))
    .filter(isValidPodDatabaseName)
    .sort();
}

function parseFindBasenames(findOutput: string): string[] {
  return findOutput
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.slice(line.lastIndexOf("/") + 1));
}

/** True when `stat -f -c %t` output is the FUSE filesystem magic. */
export function isFuseStatfsMagic(statOutput: string): boolean {
  return statOutput.trim().toLowerCase() === FUSE_STATFS_MAGIC_HEX;
}

/**
 * Run a command as dust-state. Everything touching the replica mount must run
 * as dust-state: the mount has no allow_other, so even root is denied by the
 * FUSE layer.
 */
function asPodStateUser(
  executable: string,
  args: readonly RootCommandArg[]
): RootCommand {
  if (!executable.startsWith("/")) {
    throw new Error(
      `pod-state command executable must be absolute: ${executable}`
    );
  }
  return rootCommand.exec(RUNUSER_BIN, [
    "-u",
    POD_STATE_USER,
    "--",
    executable,
    ...args,
  ]);
}

/**
 * Run a command as dust-state with the credential-selection environment
 * riding ARGV (runuser strips the environment — the E2 replica-mount
 * precedent). Only PATHS ride argv: the staged shared config points at the
 * credential file, so no secret material ever appears in the command.
 */
function asPodStateUserEnv(
  executable: string,
  args: readonly RootCommandArg[]
): RootCommand {
  // Composed on asPodStateUser (the same runuser wrapper): the env pieces
  // are the command, the real executable its first argument. AWS_CA_BUNDLE
  // is STRIPPED deliberately: /etc/environment ships the dust egress trust
  // bundle and runuser's pam_env applies it to this session, but
  // litestream's aws-sdk-go-v2 cannot inject a CA bundle into its custom
  // HTTP client (no WithTransporter — v0.5.13) and dies in LoadDefaultConfig.
  // dust-state egress is direct (the nftables ruleset scopes uid 1003), so
  // the system roots suffice — and the systemd daemon never sees the var
  // (no PAM), which is why uploads work without it.
  return asPodStateUser("/usr/bin/env", [
    "AWS_CA_BUNDLE=",
    `AWS_CONFIG_FILE=${LITESTREAM_AWS_CONFIG_PATH}`,
    `AWS_PROFILE=${LITESTREAM_PROFILE_NAME}`,
    executable,
    ...args,
  ]);
}

/**
 * The S3 arm's per-database restore command. Exported for testing (the GCS
 * buildMountCommand precedent): the pin under test is that only PATHS ride
 * argv — never credential material.
 */
export function buildPodStateS3RestoreCommand({
  bucket,
  statePrefix,
  name,
  region,
  tmpPath,
}: {
  bucket: string;
  statePrefix: string;
  name: string;
  region: string;
  tmpPath: string;
}): RootCommand {
  return asPodStateUserEnv(LITESTREAM_BIN, [
    "restore",
    "-if-replica-exists",
    "-o",
    tmpPath,
    buildS3ReplicaUrl({ bucket, statePrefix, name, region }),
  ]);
}

function execFailure(
  label: string,
  result: { exitCode: number; stdout: string; stderr: string }
): Error {
  return new Error(
    `${label} failed (exit ${result.exitCode}): ${result.stderr || result.stdout || "no output"}`
  );
}

/**
 * Cold-start bring-up, called from the freshlyCreated lifecycle branch AFTER
 * the mounts are up (the GCS arm's restore reads through the replica mount;
 * the S3 arm's host-side enumeration needs nothing in-sandbox). Failures
 * block sandbox readiness on purpose: `invoke` awaits `ensurePodSandboxReady`,
 * which is what guarantees no function ever runs against a half-restored
 * database.
 */
export async function setupPodStateOnColdStart(
  auth: Authenticator,
  sandbox: SandboxResource,
  opts: {
    image: SandboxImage;
    /** The owning pod's space sId — required: the S3 arm's replica prefix and mint depend on it. */
    podId: string;
  }
): Promise<Result<void, Error>> {
  if (opts.image.hasCapability("s3_pod_state")) {
    return setupPodStateOnColdStartS3(auth, sandbox, opts);
  }
  return setupPodStateOnColdStartGcs(auth, sandbox);
}

/**
 * GCS arm (capability absent — byte-identical to the pre-E5 flow): enumerate
 * the FUSE-mounted replica dir, restore each database, start the daemon.
 */
async function setupPodStateOnColdStartGcs(
  auth: Authenticator,
  sandbox: SandboxResource
): Promise<Result<void, Error>> {
  const childLogger = logger.child({
    sandboxId: sandbox.sId,
    workspaceId: auth.getNonNullableWorkspace().sId,
  });

  return traceSandboxStartupPhase("pod_state_setup", async () => {
    // 1. Enumerate replicated databases (as dust-state, through the mount).
    const namesResult = await traceSandboxStartupPhase(
      "pod_state.enumerate",
      () => listReplicaDatabases(auth, sandbox)
    );
    if (namesResult.isErr()) {
      childLogger.error(
        { err: namesResult.error },
        "Pod state cold start: replica enumeration failed"
      );
      return namesResult;
    }
    const names = namesResult.value;

    // 2. Restore each database: temp file + quick_check + atomic rename.
    // Concurrent (bounded): each restore is one sandbox exec streaming
    // through the replica mount, so the wall clock is the slowest database
    // instead of the sum — and every database keeps its own exec timeout.
    const restoreResults = await concurrentExecutor(
      names,
      async (name) => {
        const restoreResult = await traceSandboxStartupPhase(
          "pod_state.restore_db",
          () => restorePodDatabase(auth, sandbox, name),
          { database: name }
        );
        if (restoreResult.isErr()) {
          childLogger.error(
            { err: restoreResult.error, database: name },
            "Pod state cold start: database restore failed"
          );
        }
        return restoreResult;
      },
      { concurrency: 10 }
    );
    const firstRestoreError = restoreResults.find((result) => result.isErr());
    if (firstRestoreError) {
      return firstRestoreError;
    }

    // 3. Start the daemon (unit + static directory-watcher config baked into
    // the image; the unit is deliberately not enabled at boot so it cannot
    // write to the unmounted replica dir or manage files mid-restore). The
    // watcher discovers the restored files and any database created later.
    // Awaited: a sandbox whose replication never started must not become
    // ready.
    const startResult = await traceSandboxStartupPhase(
      "pod_state.start_daemon",
      () => startLitestreamDaemon(auth, sandbox)
    );
    if (startResult.isErr()) {
      childLogger.error(
        { err: startResult.error },
        "Pod state cold start: litestream daemon start failed"
      );
      return startResult;
    }

    childLogger.info(
      { databases: names },
      "Pod state cold start: restore complete, litestream started"
    );
    return new Ok(undefined);
  });
}

/**
 * S3 arm (image has `s3_pod_state`): stage session + replica config, then
 * enumerate + restore + start. The replica is litestream's NATIVE s3 driver:
 * nothing here reads or writes through a FUSE mount.
 */
async function setupPodStateOnColdStartS3(
  auth: Authenticator,
  sandbox: SandboxResource,
  opts: { image: SandboxImage; podId: string }
): Promise<Result<void, Error>> {
  const childLogger = logger.child({
    sandboxId: sandbox.sId,
    workspaceId: auth.getNonNullableWorkspace().sId,
  });

  return traceSandboxStartupPhase("pod_state_setup", async () => {
    // 1. Stage the litestream session (credential_process shared config under
    // the dust-state root) — restore and daemon both consume it.
    const stageResult = await traceSandboxStartupPhase(
      "pod_state.stage_session",
      () =>
        mintAndStageLitestreamSession({
          auth,
          sandbox,
          podId: opts.podId,
          childLogger,
        })
    );
    if (stageResult.isErr()) {
      childLogger.error(
        { err: stageResult.error },
        "Pod state cold start (S3): session staging failed"
      );
      return stageResult;
    }

    // 2. Rewrite /etc/litestream.yml with the S3 replica (the baked GCS
    // default stays for rollback; the daemon must never start against it
    // here, so the rewrite strictly precedes the start step).
    const configResult = await stageLitestreamS3Config({
      auth,
      sandbox,
      podId: opts.podId,
    });
    if (configResult.isErr()) {
      childLogger.error(
        { err: configResult.error },
        "Pod state cold start (S3): replica config staging failed"
      );
      return configResult;
    }

    // 3. Enumerate databases: the S3 replica (host-side listing of the
    // private-upload store — the same configured bucket the replica writes
    // to) ∪ the in-sandbox replica dir (the GCS-mount fallback source for
    // pre-E5 pods; an absent mount yields an empty list, never an error —
    // the image always creates the directory).
    const namesResult = await traceSandboxStartupPhase(
      "pod_state.enumerate",
      () =>
        listS3ArmReplicaDatabases({
          auth,
          sandbox,
          workspaceId: auth.getNonNullableWorkspace().sId,
          podId: opts.podId,
        })
    );
    if (namesResult.isErr()) {
      childLogger.error(
        { err: namesResult.error },
        "Pod state cold start (S3): replica enumeration failed"
      );
      return namesResult;
    }
    const { names, fileNames } = namesResult.value;

    // 4. Restore each database. Concurrent (bounded) — same rationale as the
    // GCS arm: the wall clock is the slowest database, each keeps its own
    // exec timeout.
    const restoreResults = await concurrentExecutor(
      names,
      async (name) => {
        const restoreResult = await traceSandboxStartupPhase(
          "pod_state.restore_db",
          () =>
            restorePodDatabaseS3({
              auth,
              sandbox,
              name,
              podId: opts.podId,
              fileNames,
              childLogger,
            }),
          { database: name }
        );
        if (restoreResult.isErr()) {
          childLogger.error(
            { err: restoreResult.error, database: name },
            "Pod state cold start (S3): database restore failed"
          );
        }
        return restoreResult;
      },
      { concurrency: 10 }
    );
    const firstRestoreError = restoreResults.find((result) => result.isErr());
    if (firstRestoreError) {
      return firstRestoreError;
    }

    // 5. Start the daemon — ONLY after session + config are staged and the
    // restore is done (the shared ordering invariant; the unit is not
    // enabled at boot, so a sandbox that never reaches this step never
    // replicates against a missing config). Awaited: a sandbox whose
    // replication never started must not become ready.
    const startResult = await traceSandboxStartupPhase(
      "pod_state.start_daemon",
      () => startLitestreamDaemon(auth, sandbox)
    );
    if (startResult.isErr()) {
      childLogger.error(
        { err: startResult.error },
        "Pod state cold start (S3): litestream daemon start failed"
      );
      return startResult;
    }

    childLogger.info(
      { databases: names },
      "Pod state cold start (S3): restore complete, litestream started"
    );
    return new Ok(undefined);
  });
}

/**
 * Mint one pod-state litestream session (the E1 builder, prefix-scoped to
 * the pod's state prefix) and stage it as a credential_process shared config
 * under the dust-state staging root. The payload rides stdin — never argv,
 * logs, or traces.
 */
async function mintAndStageLitestreamSession({
  auth,
  sandbox,
  podId,
  childLogger,
}: {
  auth: Authenticator;
  sandbox: SandboxResource;
  podId: string;
  childLogger: typeof logger;
}): Promise<Result<void, Error>> {
  const workspaceId = auth.getNonNullableWorkspace().sId;

  const roleArnResult = await getSandboxStorageMountRoleArn();
  if (roleArnResult.isErr()) {
    return roleArnResult;
  }
  // Required for writes to the SSE-KMS private-uploads bucket (the E1
  // intersection: the unconditional kms pair must be IN the session policy).
  // Unset keeps the loud warn-and-proceed posture recorded by E4 — the
  // pre-sleep don't-pause gate is what protects durability, and production
  // carries the env (E5 adds it to d2_front_common_env).
  const kmsKeyArn = config.getOptionalSandboxStorageKmsKeyArn();
  if (kmsKeyArn === undefined) {
    childLogger.warn(
      "DUST_SANDBOX_STORAGE_KMS_KEY_ARN is unset: the pod-state litestream session cannot write to the SSE-KMS private-uploads bucket (every PutObject dies in the policy intersection — E1 battery lesson). Reads and lists still work."
    );
  }

  const mintResult = await traceSandboxStartupPhase(
    "pod_state.mint_session",
    () =>
      mintSandboxMountSession({
        roleArn: roleArnResult.value,
        bucket: fileStorageConfig.getPrivateUploadsBucket(),
        prefixes: [
          {
            prefix: getPodStatePrefix({ workspaceId, podId }),
            readOnly: false,
          },
        ],
        kmsKeyArn,
        // Host-side battery knob (chained-principal 3600s cap, E1 lesson);
        // unset in production → the token module's 12h default.
        durationSeconds: config.getOptionalSandboxSessionDurationSeconds(),
        roleSessionName: buildSandboxMountRoleSessionName({
          workspaceId,
          target: { kind: "pod_state", id: podId },
          purpose: "sbxls3",
        }),
      })
  );
  if (mintResult.isErr()) {
    return mintResult;
  }

  for (const [command, stdin] of [
    [buildLitestreamStagingDirCommand(), undefined],
    [
      buildLitestreamAwsConfigStageCommand(),
      buildLitestreamAwsConfigContent({
        region: fileStorageConfig.getAwsRegion(),
      }),
    ],
    [
      buildLitestreamCredsStageCommand(),
      buildCredentialProcessJson(mintResult.value),
    ],
  ] as const) {
    const result = await sandbox.execRoot(auth, command, { stdin });
    if (result.isErr()) {
      return result;
    }
    if (result.value.exitCode !== 0) {
      return new Err(
        execFailure("pod state litestream session staging", result.value)
      );
    }
  }
  return new Ok(undefined);
}

/** Rewrite /etc/litestream.yml with the native s3 replica (dust-state-readable 0600). */
async function stageLitestreamS3Config({
  auth,
  sandbox,
  podId,
}: {
  auth: Authenticator;
  sandbox: SandboxResource;
  podId: string;
}): Promise<Result<void, Error>> {
  const result = await sandbox.execRoot(
    auth,
    buildLitestreamConfigStageCommand(),
    {
      stdin: buildLitestreamS3ConfigYaml({
        bucket: fileStorageConfig.getPrivateUploadsBucket(),
        region: fileStorageConfig.getAwsRegion(),
        statePrefix: getPodStatePrefix({
          workspaceId: auth.getNonNullableWorkspace().sId,
          // The daemon physically cannot write outside the session policy's
          // prefix: staging the pod's own prefix keeps config and mint
          // identical (defense in depth beside the policy).
          podId,
        }),
      }),
    }
  );
  if (result.isErr()) {
    return result;
  }
  if (result.value.exitCode !== 0) {
    return new Err(
      execFailure("pod state litestream config staging", result.value)
    );
  }
  return new Ok(undefined);
}

/**
 * Re-arm the S3 arm's replication: fresh session staged, replica config
 * re-staged, daemon restarted (it re-reads the staged credentials and config
 * at process start — static otherwise), liveness verified. Used by the
 * pre-sleep flush AND the wake hook. The config re-stage is deliberate: a
 * plain start of a never-started daemon would otherwise hit the BAKED GCS
 * config on a half-failed cold start (silently wrong replica store) — after
 * this function, config+creds+daemon are always mutually consistent.
 */
async function refreshLitestreamS3Session({
  auth,
  sandbox,
  podId,
  childLogger,
}: {
  auth: Authenticator;
  sandbox: SandboxResource;
  podId: string;
  childLogger: typeof logger;
}): Promise<Result<void, Error>> {
  const stageResult = await mintAndStageLitestreamSession({
    auth,
    sandbox,
    podId,
    childLogger,
  });
  if (stageResult.isErr()) {
    return stageResult;
  }
  const configResult = await stageLitestreamS3Config({ auth, sandbox, podId });
  if (configResult.isErr()) {
    return configResult;
  }
  const restartResult = await sandbox.execRoot(
    auth,
    rootCommand.exec(SYSTEMCTL_BIN, ["restart", LITESTREAM_UNIT_NAME]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (restartResult.isErr()) {
    return restartResult;
  }
  if (restartResult.value.exitCode !== 0) {
    return new Err(
      execFailure("pod state litestream daemon restart", restartResult.value)
    );
  }
  const activeResult = await sandbox.execRoot(
    auth,
    rootCommand.exec(SYSTEMCTL_BIN, [
      "is-active",
      "--quiet",
      LITESTREAM_UNIT_NAME,
    ]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (activeResult.isErr()) {
    return activeResult;
  }
  if (activeResult.value.exitCode !== 0) {
    return new Err(
      execFailure(
        "pod state litestream daemon liveness after restart",
        activeResult.value
      )
    );
  }
  return new Ok(undefined);
}

/**
 * Wake-from-pause hook (S3 arm only): the snapshot preserved the daemon but
 * its credentials predate the pause — restart it onto the freshly staged
 * session so replication resumes immediately instead of waiting for the
 * pre-sleep flush. Failure is NON-FATAL by design: durability is gated by
 * the pre-sleep flush (which re-runs this same refresh under its
 * don't-pause contract), so a failed wake refresh must not block serving.
 */
export async function ensurePodStateOnWake(
  auth: Authenticator,
  sandbox: SandboxResource,
  opts: {
    image: SandboxImage;
    podId: string;
  }
): Promise<Result<void, Error>> {
  if (!opts.image.hasCapability("s3_pod_state")) {
    // GCS arm: the Firecracker snapshot preserves daemon, socket, mounts and
    // database files; the mount refresh handled credential rotation.
    return new Ok(undefined);
  }
  const childLogger = logger.child({
    sandboxId: sandbox.sId,
    workspaceId: auth.getNonNullableWorkspace().sId,
  });
  return refreshLitestreamS3Session({
    auth,
    sandbox,
    podId: opts.podId,
    childLogger,
  });
}

/**
 * Enumerate the S3 arm's replica sources: host-side keys under the state
 * prefix (the private-upload store — in production the S3 backend; local dev
 * runs GCS-backed images without the capability, so this arm never faces a
 * GCS store) ∪ the in-sandbox replica dir (the GCS-mount fallback source).
 */
async function listS3ArmReplicaDatabases({
  auth,
  sandbox,
  workspaceId,
  podId,
}: {
  auth: Authenticator;
  sandbox: SandboxResource;
  workspaceId: string;
  podId: string;
}): Promise<Result<{ names: string[]; fileNames: string[] }, Error>> {
  const statePrefix = getPodStatePrefix({ workspaceId, podId });

  // Host-side: the S3 replica is the durability source of truth post-E5. A
  // listing failure must FAIL cold start (never read as "empty" — the
  // empty-vs-failed distinction is this ticket's core trap).
  let keys: string[];
  try {
    const listing = await getPrivateUploadBucket().getAllFilesByPrefix({
      prefix: `${statePrefix}/`,
    });
    keys = listing.files.map((file) => file.name);
  } catch (err) {
    return new Err(normalizeError(err));
  }
  const s3Names = parseS3ReplicaDatabaseNames({ statePrefix, keys });

  // In-sandbox: the GCS-mount fallback source (empty when the replica mount
  // is absent — post-cutover S3-adapter pods). Enumeration failure here also
  // blocks cold start, matching the GCS arm's posture.
  const findResult = await listReplicaDatabases(auth, sandbox);
  if (findResult.isErr()) {
    return findResult;
  }

  return new Ok({
    names: mergeReplicaDatabaseNames(s3Names, findResult.value),
    fileNames: findResult.value,
  });
}

/**
 * Restore one database on the S3 arm: the native s3 replica first; if it has
 * nothing restorable (`-if-replica-exists` exits 0 without writing the
 * output file) and the GCS-mount replica dir lists the database, fall back
 * to the file:// replica — the pre-E5 bridge (pod state that only exists on
 * GCS must still come back after a cold restart; census: no such pods exist
 * in production, this covers dev continuity and design correctness). The
 * empty-vs-failed distinction is asserted by the CALLER (host-side listing
 * precedes restore; a green-looking skip when the prefix listing itself
 * failed is impossible — enumeration failures block cold start above).
 */
async function restorePodDatabaseS3({
  auth,
  sandbox,
  name,
  podId,
  fileNames,
  childLogger,
}: {
  auth: Authenticator;
  sandbox: SandboxResource;
  name: string;
  podId: string;
  /** The in-sandbox replica-dir listing from enumeration — threaded down so the fallback never re-runs the find per database. */
  fileNames: string[];
  childLogger: typeof logger;
}): Promise<Result<void, Error>> {
  const workspaceId = auth.getNonNullableWorkspace().sId;
  const tmpPath = `${POD_STATE_DATABASES_DIR}/.restore-${name}.db`;
  const statePrefix = getPodStatePrefix({ workspaceId, podId });

  const failAndCleanup = async (err: Error): Promise<Result<void, Error>> => {
    await sandbox.execRoot(
      auth,
      rootCommand.exec(RM_BIN, ["-f", "--", tmpPath]),
      { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
    );
    return new Err(err);
  };

  // 1. S3 replica restore. Credentials ride PATHS in argv (the staged
  // shared config; runuser strips the environment — the E2 precedent).
  const s3RestoreResult = await sandbox.execRoot(
    auth,
    buildPodStateS3RestoreCommand({
      bucket: fileStorageConfig.getPrivateUploadsBucket(),
      statePrefix,
      name,
      region: fileStorageConfig.getAwsRegion(),
      tmpPath,
    }),
    { timeoutMs: RESTORE_EXEC_TIMEOUT_MS }
  );
  if (s3RestoreResult.isErr()) {
    return s3RestoreResult;
  }
  if (s3RestoreResult.value.exitCode !== 0) {
    return failAndCleanup(
      execFailure(`litestream s3 restore of ${name}`, s3RestoreResult.value)
    );
  }

  // 2. Did the S3 replica yield a file? If not and the GCS-mount replica has
  // the database, restore from there instead.
  const restoredResult = await sandbox.execRoot(
    auth,
    rootCommand.exec(TEST_BIN, ["-f", tmpPath]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (restoredResult.isErr()) {
    return restoredResult;
  }
  if (restoredResult.value.exitCode !== 0) {
    const gcsHasDb = fileNames.includes(name);
    if (!gcsHasDb) {
      childLogger.warn(
        { database: name },
        "Pod state cold start (S3): no restorable backup on either replica — skipping database"
      );
      return new Ok(undefined);
    }
    childLogger.info(
      { database: name },
      "Pod state cold start (S3): S3 replica empty — restoring from the GCS replica mount (pre-E5 bridge)"
    );
    const fileRestoreResult = await sandbox.execRoot(
      auth,
      asPodStateUser(LITESTREAM_BIN, [
        "restore",
        "-if-replica-exists",
        "-o",
        tmpPath,
        `file://${POD_STATE_REPLICA_DIR}/${name}.db`,
      ]),
      { timeoutMs: RESTORE_EXEC_TIMEOUT_MS }
    );
    if (fileRestoreResult.isErr()) {
      return fileRestoreResult;
    }
    if (fileRestoreResult.value.exitCode !== 0) {
      return failAndCleanup(
        execFailure(
          `litestream file restore of ${name}`,
          fileRestoreResult.value
        )
      );
    }
    const fileRestoredResult = await sandbox.execRoot(
      auth,
      rootCommand.exec(TEST_BIN, ["-f", tmpPath]),
      { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
    );
    if (fileRestoredResult.isErr()) {
      return fileRestoredResult;
    }
    if (fileRestoredResult.value.exitCode !== 0) {
      childLogger.warn(
        { database: name },
        "Pod state cold start (S3): file replica has the database but nothing restorable — skipping"
      );
      return new Ok(undefined);
    }
  }

  // 3. Shared tail: integrity gate + finalize (identical to the GCS arm).
  return verifyAndFinalizeRestore({
    auth,
    sandbox,
    name,
    tmpPath,
    failAndCleanup,
  });
}

/**
 * Integrity gate + finalize shared by both restore arms: quick_check, chmod
 * 660 (the restored file must be writable by group `agent` — function code
 * runs as agent-proxied — as well as by dust-state; the databases dir is
 * setgid so the group is already `agent`), atomic same-filesystem rename.
 */
async function verifyAndFinalizeRestore({
  auth,
  sandbox,
  name,
  tmpPath,
  failAndCleanup,
}: {
  auth: Authenticator;
  sandbox: SandboxResource;
  name: string;
  tmpPath: string;
  failAndCleanup: (err: Error) => Promise<Result<void, Error>>;
}): Promise<Result<void, Error>> {
  // Integrity gate: corrupt LTX chains fail the restore itself loudly, but
  // quick_check also catches page-level corruption that slipped through.
  const checkResult = await sandbox.execRoot(
    auth,
    asPodStateUser(SQLITE3_BIN, ["--", tmpPath, "PRAGMA quick_check;"]),
    { timeoutMs: RESTORE_EXEC_TIMEOUT_MS }
  );
  if (checkResult.isErr()) {
    return checkResult;
  }
  if (
    checkResult.value.exitCode !== 0 ||
    checkResult.value.stdout.trim() !== "ok"
  ) {
    return failAndCleanup(
      new Error(
        `PRAGMA quick_check failed for restored database ${name}: ${
          checkResult.value.stdout || checkResult.value.stderr || "no output"
        }`
      )
    );
  }

  const finalizeResult = await sandbox.execRoot(
    auth,
    rootCommand.and([
      rootCommand.exec(CHMOD_BIN, ["660", "--", tmpPath]),
      rootCommand.exec(MV_BIN, [
        "-f",
        "--",
        tmpPath,
        `${POD_STATE_DATABASES_DIR}/${name}.db`,
      ]),
    ]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (finalizeResult.isErr()) {
    return finalizeResult;
  }
  if (finalizeResult.value.exitCode !== 0) {
    return failAndCleanup(
      execFailure(`pod state restore finalize of ${name}`, finalizeResult.value)
    );
  }

  return new Ok(undefined);
}

async function listReplicaDatabases(
  auth: Authenticator,
  sandbox: SandboxResource
): Promise<Result<string[], Error>> {
  const result = await sandbox.execRoot(
    auth,
    asPodStateUser(FIND_BIN, [
      POD_STATE_REPLICA_DIR,
      "-mindepth",
      "1",
      "-maxdepth",
      "1",
      "-type",
      "d",
    ]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (result.isErr()) {
    return result;
  }
  if (result.value.exitCode !== 0) {
    return new Err(execFailure("pod state replica enumeration", result.value));
  }
  return new Ok(parseReplicaDatabaseNames(result.value.stdout));
}

async function restorePodDatabase(
  auth: Authenticator,
  sandbox: SandboxResource,
  name: string
): Promise<Result<void, Error>> {
  const tmpPath = `${POD_STATE_DATABASES_DIR}/.restore-${name}.db`;
  // Replica subdir named by database FILENAME (directory watcher layout).
  const replicaUrl = `file://${POD_STATE_REPLICA_DIR}/${name}.db`;

  const failAndCleanup = async (err: Error): Promise<Result<void, Error>> => {
    // Best effort: a leftover temp file is invisible to enumeration (dotfile)
    // and overwritten by the next restore attempt anyway.
    await sandbox.execRoot(
      auth,
      rootCommand.exec(RM_BIN, ["-f", "--", tmpPath]),
      {
        timeoutMs: PROBE_EXEC_TIMEOUT_MS,
      }
    );
    return new Err(err);
  };

  // Restore into a temp file in the SAME directory so the final rename is an
  // atomic same-filesystem move. Runs as dust-state (replica mount access).
  // -if-replica-exists tolerates a replica directory with no restorable
  // backup (e.g. a crash during the very first LTX upload leaving only a
  // stray .tmp object): litestream then exits 0 WITHOUT writing the output
  // file, and we skip the database instead of bricking every cold start of
  // the pod.
  const restoreResult = await sandbox.execRoot(
    auth,
    asPodStateUser(LITESTREAM_BIN, [
      "restore",
      "-if-replica-exists",
      "-o",
      tmpPath,
      replicaUrl,
    ]),
    { timeoutMs: RESTORE_EXEC_TIMEOUT_MS }
  );
  if (restoreResult.isErr()) {
    return restoreResult;
  }
  if (restoreResult.value.exitCode !== 0) {
    return failAndCleanup(
      execFailure(`litestream restore of ${name}`, restoreResult.value)
    );
  }

  const restoredResult = await sandbox.execRoot(
    auth,
    rootCommand.exec(TEST_BIN, ["-f", tmpPath]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (restoredResult.isErr()) {
    return restoredResult;
  }
  if (restoredResult.value.exitCode !== 0) {
    logger.warn(
      { database: name },
      "Pod state cold start: replica directory has no restorable backup — skipping database"
    );
    return new Ok(undefined);
  }

  return verifyAndFinalizeRestore({
    auth,
    sandbox,
    name,
    tmpPath,
    failAndCleanup,
  });
}

async function startLitestreamDaemon(
  auth: Authenticator,
  sandbox: SandboxResource
): Promise<Result<void, Error>> {
  const result = await sandbox.execRoot(
    auth,
    rootCommand.exec(SYSTEMCTL_BIN, ["start", LITESTREAM_UNIT_NAME]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (result.isErr()) {
    return result;
  }
  if (result.value.exitCode !== 0) {
    return new Err(execFailure("litestream daemon start", result.value));
  }
  return new Ok(undefined);
}

/**
 * Shared pre-sleep failure triage: a sandbox that is already gone is a no-op
 * success; anything else records the failure health metric, logs with the
 * stable "not pausing" message, and propagates the error (the caller must
 * not pause).
 */
function triagePreSleepFailure(
  failure: Result<void, Error>,
  message: string,
  ctx: { workspaceId: string },
  childLogger: typeof logger
): Result<void, Error> {
  if (!failure.isErr()) {
    return new Ok(undefined);
  }
  if (failure.error instanceof SandboxNotFoundError) {
    return new Ok(undefined);
  }
  recordPodStateHealth("failure", ctx);
  childLogger.error({ err: failure.error }, message);
  return failure;
}

/**
 * Pre-sleep health check (reaper sleep, pauseForApproval, and best-effort
 * before kill-requested destroys): make sure every committed transaction
 * reached the replica (GCS FUSE mount on the GCS arm; the native S3 replica
 * on the S3 arm) before the VM is allowed to pause (and later be destroyed).
 *
 * Databases created after cold start are the directory watcher's job (config
 * discovery within seconds); this only checks that the daemon is actually
 * active (starting it when dead, e.g. after a half-failed cold start) and
 * then syncs each live database.
 *
 * S3 arm (opts.s3PodState set): the refresh step mints + stages a fresh
 * session and RESTARTS the daemon (aws-sdk-go-v2 env/shared-config
 * credentials are static for the process lifetime — a sandbox idle past the
 * session's expiry could never flush otherwise), which is also the
 * reachability proof; the FUSE statfs check is skipped (no mount in this
 * arm's durability path).
 *
 * On any failure the caller must NOT pause. A failure health metric +
 * logger.error with a stable message are emitted — Datadog monitors do the
 * paging. A `SandboxNotFoundError` from the provider is treated as success:
 * the sandbox is already gone, there is nothing left to sync, and exec already
 * marked the row deleted.
 */
export async function ensurePodStateHealthOnSleep(
  auth: Authenticator,
  sandbox: SandboxResource,
  opts: {
    /**
     * GCS arm: rewrites the root-owned per-mount credentials. The sync
     * flushes LTX files through gcsfuse, and a sandbox can sit idle past the
     * CAB token's ~1h lifetime (reaper backlog): without a refresh the sync
     * would fail on every retry, forever.
     */
    refreshMountCredential?: () => Promise<Result<void, Error>>;
    /**
     * S3 arm: mint + stage a fresh litestream session and restart the daemon
     * so it re-reads the staged credentials (static for the process
     * lifetime). Exclusive with refreshMountCredential; replaces both the
     * GCS credential refresh and the FUSE liveness check on this arm.
     */
    s3PodState?: { podId: string };
  } = {}
): Promise<Result<void, Error>> {
  const ctx = { workspaceId: auth.getNonNullableWorkspace().sId };
  const childLogger = logger.child({
    sandboxId: sandbox.sId,
    workspaceId: ctx.workspaceId,
  });

  // 0. Fresh credentials for the flush below.
  if (opts.s3PodState) {
    const refreshResult = await refreshLitestreamS3Session({
      auth,
      sandbox,
      podId: opts.s3PodState.podId,
      childLogger,
    });
    if (refreshResult.isErr()) {
      return triagePreSleepFailure(
        refreshResult,
        "Pod state pre-sleep: litestream session refresh failed — not pausing",
        ctx,
        childLogger
      );
    }
  } else if (opts.refreshMountCredential) {
    const refreshResult = await opts.refreshMountCredential();
    if (refreshResult.isErr()) {
      return triagePreSleepFailure(
        refreshResult,
        "Pod state pre-sleep: GCS credential refresh failed — not pausing",
        ctx,
        childLogger
      );
    }
  }

  // 1. Mount liveness (statfs magic): a cleanly-unmounted replica path makes
  // litestream write to the underlying local directory and SUCCEED silently,
  // so a passing sync would be meaningless. S3 arm: no mount exists in the
  // durability path — the mint+restart above re-armed the daemon, and the
  // sync below is the end-to-end proof.
  if (!opts.s3PodState) {
    const livenessResult = await checkReplicaMountLiveness(auth, sandbox);
    if (livenessResult.isErr()) {
      return triagePreSleepFailure(
        livenessResult,
        "Pod state pre-sleep: replica mount is not a live FUSE mount — not pausing",
        ctx,
        childLogger
      );
    }
  }

  // 2. Managed set: enumerate live databases, dropping files that are not
  // real SQLite databases. The dir is deliberately workload-writable, so a
  // planted garbage `.db` must be excluded (alerted) rather than allowed to
  // wedge the pod's lifecycle with forever-failing syncs.
  const namesResult = await listValidLiveDatabases(auth, sandbox, ctx);
  if (namesResult.isErr()) {
    return triagePreSleepFailure(
      namesResult,
      "Pod state pre-sleep: database enumeration failed — not pausing",
      ctx,
      childLogger
    );
  }
  const names = namesResult.value;

  // 3. Daemon liveness: the sync below needs the control socket, and a dead
  // or never-started daemon (e.g. a half-failed cold start) means nothing is
  // replicating. Start it if needed — on the S3 arm the refresh above has
  // already re-staged config + credentials, so a plain start recovers the
  // full managed set; on the GCS arm the static baked config plays that
  // role.
  const daemonResult = await ensureLitestreamDaemonActive(
    auth,
    sandbox,
    childLogger
  );
  if (daemonResult.isErr()) {
    return triagePreSleepFailure(
      daemonResult,
      "Pod state pre-sleep: litestream daemon is not active — not pausing",
      ctx,
      childLogger
    );
  }

  // 4. Sync each database through the daemon control socket.
  for (const name of names) {
    const dbPath = `${POD_STATE_DATABASES_DIR}/${name}.db`;
    const syncResult = await sandbox.execRoot(
      auth,
      rootCommand.exec(LITESTREAM_BIN, [
        "sync",
        "-wait",
        "-timeout",
        SYNC_WAIT_TIMEOUT_SECONDS,
        "-socket",
        LITESTREAM_SOCKET_PATH,
        "--",
        dbPath,
      ]),
      { timeoutMs: SYNC_EXEC_TIMEOUT_MS }
    );

    const failure = syncResult.isErr()
      ? syncResult.error
      : syncResult.value.exitCode !== 0
        ? execFailure(`litestream sync of ${name}`, syncResult.value)
        : null;

    if (failure) {
      if (failure instanceof SandboxNotFoundError) {
        return new Ok(undefined);
      }
      recordPodStateHealth("failure", ctx);
      childLogger.error(
        { err: failure, database: name },
        "Pod state pre-sleep: litestream sync failed — restarting daemon, not pausing"
      );
      // Best-effort recovery; the reaper retries the whole check on its next
      // cycle (status stays `running`). The config the daemon re-reads on
      // start is the GCS arm's baked one, or the S3 arm's last front-staged
      // one (in /etc; the staged credentials in /run/dust-litestream-state
      // survive a plain restart with it) — and the directory watcher
      // re-discovers every live database on start, so a plain restart
      // recovers the full managed set on BOTH arms.
      await sandbox.execRoot(
        auth,
        rootCommand.exec(SYSTEMCTL_BIN, ["restart", LITESTREAM_UNIT_NAME]),
        { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
      );
      return new Err(failure);
    }
  }

  recordPodStateHealth("success", ctx);

  return new Ok(undefined);
}

async function checkReplicaMountLiveness(
  auth: Authenticator,
  sandbox: SandboxResource
): Promise<Result<void, Error>> {
  // As dust-state: without allow_other the FUSE layer denies every other uid,
  // including root. `stat -f -c %t` prints the statfs filesystem magic.
  const result = await sandbox.execRoot(
    auth,
    asPodStateUser(STAT_BIN, ["-f", "-c", "%t", POD_STATE_REPLICA_MOUNT_POINT]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (result.isErr()) {
    return result;
  }
  if (result.value.exitCode !== 0) {
    return new Err(execFailure("pod state replica statfs", result.value));
  }
  if (!isFuseStatfsMagic(result.value.stdout)) {
    return new Err(
      new Error(
        `pod state replica mount point is not a FUSE mount (statfs magic: ${result.value.stdout.trim()})`
      )
    );
  }
  return new Ok(undefined);
}

async function listLiveDatabases(
  auth: Authenticator,
  sandbox: SandboxResource
): Promise<Result<string[], Error>> {
  const result = await sandbox.execRoot(
    auth,
    rootCommand.exec(FIND_BIN, [
      POD_STATE_DATABASES_DIR,
      "-mindepth",
      "1",
      "-maxdepth",
      "1",
      "-type",
      "f",
      "-name",
      "*.db",
    ]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (result.isErr()) {
    return result;
  }
  if (result.value.exitCode !== 0) {
    return new Err(execFailure("pod state database enumeration", result.value));
  }
  return new Ok(parseLiveDatabaseNames(result.value.stdout));
}

/**
 * Live databases whose file content starts with the SQLite header magic.
 * /pod-state/databases is workload-writable by design, so enumeration output
 * must be treated as untrusted: non-SQLite files are excluded from the
 * managed set (with a warning log) instead of being handed to litestream,
 * where they would fail every sync and wedge the pod's lifecycle. A valid
 * header on a corrupt database still enters the set — its sync failure then
 * blocks-and-alerts, which is the designed behavior for real corruption.
 */
async function listValidLiveDatabases(
  auth: Authenticator,
  sandbox: SandboxResource,
  ctx: { workspaceId: string }
): Promise<Result<string[], Error>> {
  const namesResult = await listLiveDatabases(auth, sandbox);
  if (namesResult.isErr()) {
    return namesResult;
  }

  const valid: string[] = [];
  for (const name of namesResult.value) {
    const dbPath = `${POD_STATE_DATABASES_DIR}/${name}.db`;
    const headResult = await sandbox.execRoot(
      auth,
      rootCommand.exec(HEAD_BIN, ["-c", "15", "--", dbPath]),
      { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
    );
    if (headResult.isErr()) {
      return headResult;
    }
    if (
      headResult.value.exitCode === 0 &&
      headResult.value.stdout.startsWith(SQLITE_HEADER_MAGIC)
    ) {
      valid.push(name);
    } else {
      logger.warn(
        {
          sandboxId: sandbox.sId,
          workspaceId: ctx.workspaceId,
          database: name,
        },
        "Pod state: non-SQLite file in the databases dir — excluded from the managed set"
      );
    }
  }
  return new Ok(valid);
}

/**
 * Make sure the litestream unit is running, starting it when dead. The static
 * directory-watcher config re-discovers every live database on start, so a
 * plain start recovers the full managed set (e.g. after a half-failed cold
 * start that never reached the daemon-start step).
 */
async function ensureLitestreamDaemonActive(
  auth: Authenticator,
  sandbox: SandboxResource,
  childLogger: typeof logger
): Promise<Result<void, Error>> {
  const activeResult = await sandbox.execRoot(
    auth,
    rootCommand.exec(SYSTEMCTL_BIN, [
      "is-active",
      "--quiet",
      LITESTREAM_UNIT_NAME,
    ]),
    { timeoutMs: PROBE_EXEC_TIMEOUT_MS }
  );
  if (activeResult.isErr()) {
    return activeResult;
  }
  if (activeResult.value.exitCode === 0) {
    return new Ok(undefined);
  }

  childLogger.warn({}, "Pod state: litestream daemon not active — starting it");
  return startLitestreamDaemon(auth, sandbox);
}

/**
 * Delete the pod's whole state prefix from the private-upload store. State
 * objects are litestream LTX files, never FileResources, so per-file
 * deletion paths never touch them — without this, deleting a pod leaks its
 * replica chain forever. Since E5 (refs #25) the S3 arm's native litestream
 * replica writes the SAME prefix (`{statePrefix}/{db}.db/...`, the watcher
 * layout parseS3ReplicaDatabaseNames reads), so this recursive delete and
 * the replica finally target one store — pre-E5 they diverged (delete hit
 * the S3-backed store while the FUSE replica wrote GCS), which is what made
 * this leak class latent before any pod ever ran (production pod census:
 * zero, PLAN §0(a)/(b)).
 */
export async function deletePodStatePrefix(
  auth: Authenticator,
  space: SpaceResource
): Promise<Result<void, Error>> {
  try {
    await getPrivateUploadBucket().deleteByPrefix(
      getPodStateBasePath({
        workspaceId: auth.getNonNullableWorkspace().sId,
        podId: space.sId,
      })
    );
    return new Ok(undefined);
  } catch (err) {
    return new Err(normalizeError(err));
  }
}
