import config from "@app/lib/api/config";
import type { SandboxImage } from "@app/lib/api/sandbox/image/sandbox_image";
import { traceSandboxStartupPhase } from "@app/lib/api/sandbox/instrumentation";
import {
  type RootCommand,
  rootCommand,
} from "@app/lib/api/sandbox/root_command";
import {
  buildSandboxMountRoleSessionName,
  getSandboxStorageMountRoleArn,
  mintSandboxMountSession,
  type SandboxMountSession,
  type SandboxMountSessionNameTarget,
} from "@app/lib/api/sandbox/s3/token";
import type { Authenticator } from "@app/lib/auth";
import fileStorageConfig from "@app/lib/file_storage/config";
import type { SandboxResource } from "@app/lib/resources/sandbox_resource";
import logger, { type Logger } from "@app/logger/logger";
import { concurrentExecutor } from "@app/temporal/workflow_utils";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { assertNever } from "@app/types/shared/utils/assert_never";

import type { SandboxMountAdapter } from "./sandbox_mount_adapter";

const MOUNT_TIMEOUT_MS = 30_000;

/**
 * Staging roots for S3 mount credentials and the generated AWS configs (the
 * /run/dust-gcs pattern; tmpfs, recreated on cold start and preserved across
 * betaPause snapshot/restore — E0-verified on #20).
 *
 * Workload targets read their credentials as root, so they stage under a
 * root-owned root. pod_state_replica targets mount AS dust-state (runuser) —
 * runuser strips the environment and a root-0700 tree is unreadable by that
 * user — so they stage under a dust-state-owned root instead: readable by the
 * mounting user (and root), invisible to the untrusted workload uid.
 */
const CREDENTIALS_DIRECTORY = "/run/dust-s3-sbx";
const REPLICA_CREDENTIALS_DIRECTORY = "/run/dust-s3-sbx-state";
const MOUNT_S3_PATH = "/usr/bin/mount-s3";

/**
 * One entry per staging root: which root each profile's payloads land in and
 * who owns it (must be readable by the mounting user — see the roots' doc
 * above). Drives both the directory-creation pass and the per-root AWS-config
 * staging in setup.
 */
const STAGING_ROOTS: ReadonlyArray<{
  path: string;
  owner: "root" | "dust-state";
}> = [
  { path: CREDENTIALS_DIRECTORY, owner: "root" },
  { path: REPLICA_CREDENTIALS_DIRECTORY, owner: "dust-state" },
];

/**
 * Mountpoint-for-S3 is unavailable in the image despite the s3fuse capability
 * being declared — the registry and the image contents disagree. The sandbox
 * is requested killed so the next access recreates it (the GCS
 * image-helper-unavailable precedent).
 */
class S3MountToolUnavailableError extends Error {
  constructor(
    readonly mountPoint: string,
    readonly exitCode: number
  ) {
    super(
      `mount-s3 is unavailable for ${mountPoint} (exit code ${exitCode}) — the image declares s3fuse but does not carry ${MOUNT_S3_PATH}`
    );
    this.name = "S3MountToolUnavailableError";
  }
}

function profileId(index: number): string {
  return `dust-sbx-mount-${index}`;
}

function stagingRootForProfile(profile: S3MountProfile): string {
  return profile === "pod_state_replica"
    ? REPLICA_CREDENTIALS_DIRECTORY
    : CREDENTIALS_DIRECTORY;
}

function credentialPathInRoot(stagingRoot: string, index: number): string {
  return `${stagingRoot}/mount-${index}.json`;
}

function awsConfigPathInRoot(stagingRoot: string): string {
  return `${stagingRoot}/aws-config`;
}

/**
 * Per-target mount profile.
 *
 * - "workload": mounted as root with `--allow-other` so the unprivileged
 *   sandbox users can access it; permissive file/dir modes. All agent-facing
 *   mounts (conversations, pods, published sandbox-function bundles).
 * - "pod_state_replica": mounted AS `dust-state` (via runuser) so the FUSE
 *   default — only the mounting user can access the fs — makes it invisible to
 *   every other uid, including the untrusted workload uid 1003 and root. No
 *   `--allow-other`, restrictive modes. Credentials stage under the
 *   dust-state-owned root and the credential-selection env rides argv (see
 *   buildS3MountCommand).
 */
export type S3MountProfile = "workload" | "pod_state_replica";

export type S3MountTarget = {
  /**
   * Object key prefix within the bucket, no leading or trailing slash, e.g.
   * `w/{workspaceId}/conversations/{conversationId}/files`. Used in the E1
   * session policy (prefix scoping) and as the mount-s3 `--prefix` argument.
   */
  s3Prefix: string;
  sandboxMountPoint: string;
  /**
   * When set, a symlink is created from this path to `sandboxMountPoint` after
   * mounting so that old hardcoded paths (`/files/conversation`, `/files/pod`)
   * keep working.
   */
  legacySandboxMountPoint: string | null;
  /** Read-only targets mint the read-only session-policy variant (writes denied at AWS, not just at the mount). */
  readOnly: boolean;
  mountProfile: S3MountProfile;
  /** Identifies the mount in the AssumeRole RoleSessionName (E1's builder). */
  nameTarget: SandboxMountSessionNameTarget;
};

/**
 * Everything one target's mount operations need, bundled for the mount /
 * verify / wake-ladder helpers: the execution environment, the bucket region,
 * the per-sandbox logger, the target with its global profile index, and the
 * running phase — "s3.mount" on cold-start setup, "s3.remount" on the wake
 * ladder (only the trace phase and log wording differ).
 */
type S3MountOperationContext = {
  auth: Authenticator;
  sandbox: SandboxResource;
  region: string;
  target: S3MountTarget;
  targetIndex: number;
  childLogger: Logger;
  phase: "s3.mount" | "s3.remount";
};

/** The AWS credential_process JSON E0 live-proved against mount-s3 (Version 1 shape). */
function buildCredentialProcessJson(session: SandboxMountSession): string {
  return JSON.stringify({
    Version: 1,
    AccessKeyId: session.accessKeyId,
    SecretAccessKey: session.secretAccessKey,
    SessionToken: session.sessionToken,
    Expiration: session.expiration.toISOString(),
  });
}

/**
 * The AWS config file for one staging root: one profile per target staged in
 * that root, each pointing at its credential file through a credential_process
 * cat, so mount-s3 resolves credentials per mount without any HTTP broker
 * (the GCS token server is gcsfuse-specific; Mountpoint reads a creds file at
 * mount time only). Profile indices are global per sandbox, so a sandbox with
 * both workload and replica targets carries two config files whose profile
 * sets are disjoint.
 */
function buildAwsConfigFileContent({
  targetIndices,
  region,
  stagingRoot,
}: {
  targetIndices: number[];
  region: string;
  stagingRoot: string;
}): string {
  const profiles = targetIndices.map(
    (i) =>
      `[profile ${profileId(i)}]\n` +
      `region = ${region}\n` +
      `credential_process = /usr/bin/cat ${credentialPathInRoot(stagingRoot, i)}`
  );
  return profiles.join("\n\n") + "\n";
}

/**
 * Atomically stage a 0600 payload at `destinationPath`, reading the content
 * from stdin so it never appears in argv, shell history, or provider command
 * tracing. mktemp + cat + mv under a umask — the /run/dust-gcs token-writer
 * pattern E0 proved (scripts/e0-setup.sh). The staged file is owned by
 * `owner` (root for workload targets, dust-state for replica targets — the
 * mounting user must be able to read it).
 *
 * `destinationPath` and `stagingRoot` are always adapter-constructed literals
 * — never workload-influenced.
 */
function buildAtomicStageCommand(
  destinationPath: string,
  stagingRoot: string,
  owner: "root" | "dust-state"
): RootCommand {
  // Join with "; " — statement separators are load-bearing. A bare-space
  // join makes every piece after the first become ARGUMENTS to `trap` (the
  // shell dies instantly under set -e, before the stdin payload arrives) —
  // caught live by the E4 battery after bash -n passed the semantically
  // broken form (syntax-check cannot catch a merge bug).
  return rootCommand.unsafeShell(
    [
      "set -euo pipefail",
      "umask 077",
      `tmp="$(/usr/bin/mktemp ${stagingRoot}/.stage.XXXXXX)"`,
      `trap '/usr/bin/rm -f -- "$tmp"' EXIT`,
      `/usr/bin/cat > "$tmp"`,
      `/usr/bin/chown ${owner}:${owner} "$tmp"`,
      `/usr/bin/chmod 600 "$tmp"`,
      `/usr/bin/mv -f -- "$tmp" ${destinationPath}`,
      `trap - EXIT`,
    ].join("; "),
    `Atomically stage a ${owner}-owned 0600 S3 mount payload at ${destinationPath} (mktemp + cat-from-stdin + mv, the /run/dust-gcs token-writer pattern)`
  );
}

/**
 * Environment selecting a workload target's staged profile inside the root AWS
 * config (passed as execution env). Replica targets cannot use env — runuser
 * strips it — so buildS3MountCommand bakes the pair into argv instead.
 */
function workloadMountEnvVars(targetIndex: number): Record<string, string> {
  return {
    AWS_CONFIG_FILE: awsConfigPathInRoot(CREDENTIALS_DIRECTORY),
    AWS_PROFILE: profileId(targetIndex),
  };
}

/**
 * S3-specific SandboxMountAdapter.
 *
 * Mounts one private-uploads prefix per target via Mountpoint-for-S3
 * (mount-s3), authorizing each mount with its own prefix-scoped E1 STS session
 * minted host-side (one mint per target per mount event — fresh sessions on
 * every wake is the E0-locked remount-on-wake contract). Credentials are
 * staged as 0600 files under per-profile staging roots and consumed at mount
 * time only through generated AWS config files; there is no broker process
 * and no network listener (Mountpoint never re-reads credentials after mount
 * — E0-verified — so the wake path is a full remount, see refreshCredential).
 *
 * DORMANT in production since E4 (#24) registered the s3fuse capability on
 * dust-base: nothing constructs the S3 backend (the tree instantiates the
 * GCS backend at its factory sites until the data-plane cutover), so
 * `setup` and `refreshCredential` never run for production sandboxes.
 * Capability gating remains the safety rail that makes the image flip
 * itself safe — an image without mount-s3 still no-ops here.
 */
export class S3SandboxMountAdapter implements SandboxMountAdapter {
  constructor(
    private readonly bucket: string,
    private readonly targets: ReadonlyArray<S3MountTarget>,
    /**
     * Optional AssumeRole DurationSeconds override for every mint. Unset in
     * production (the token module's 12h default — the front task role is
     * unchained). Needed by host-side verification batteries: their ambient
     * principal is itself an assumed-role session, and AWS caps chained
     * AssumeRole at 3600s (E1 live lesson), so the 43200 default fails with
     * ValidationError there. Also arms sub-hour sessions for
     * expire-during-pause testing (STS floor 900s). Validation stays in the
     * token module — the single bounds authority.
     */
    private readonly sessionDurationSeconds?: number
  ) {
    if (targets.length > 4) {
      throw new Error(
        `S3SandboxMountAdapter: too many targets (${targets.length}), mount target limit is 4.`
      );
    }
  }

  /** Exposed for testing and diagnostics. */
  getTargets(): ReadonlyArray<S3MountTarget> {
    return this.targets;
  }

  /**
   * Resolve what every mint needs: the role ARN (E1's env override or
   * constructed-from-caller-identity) and the optional foundation CMK ARN.
   * The CMK is REQUIRED for writes to the SSE-KMS private-uploads bucket (the
   * session policy must carry the unconditional kms pair or every PutObject
   * dies in the intersection — E1 battery lesson); unset means a misconfigured
   * deployment, warned loudly rather than failed (reads and lists still work,
   * and the adapter stays testable without KMS). E4 must revisit the
   * warn-vs-fail decision when the capability goes live.
   */
  private async resolveMintInputs(
    childLogger: Logger
  ): Promise<
    Result<{ roleArn: string; kmsKeyArn: string | undefined }, Error>
  > {
    const roleArnResult = await getSandboxStorageMountRoleArn();
    if (roleArnResult.isErr()) {
      return roleArnResult;
    }
    const kmsKeyArn = config.getOptionalSandboxStorageKmsKeyArn();
    if (kmsKeyArn === undefined) {
      childLogger.warn(
        "DUST_SANDBOX_STORAGE_KMS_KEY_ARN is unset: minted sessions cannot write to the SSE-KMS private-uploads bucket (every PutObject dies in the policy intersection — E1 battery lesson). Reads and lists still work."
      );
    }
    return new Ok({ roleArn: roleArnResult.value, kmsKeyArn });
  }

  /**
   * Mint one target's session and stage it atomically into the target's
   * staging root. The session payload rides stdin (never argv or logs).
   */
  private async mintAndStageSession({
    auth,
    sandbox,
    roleArn,
    kmsKeyArn,
    target,
    targetIndex,
    workspaceId,
    childLogger,
  }: {
    auth: Authenticator;
    sandbox: SandboxResource;
    roleArn: string;
    kmsKeyArn: string | undefined;
    target: S3MountTarget;
    targetIndex: number;
    workspaceId: string;
    childLogger: Logger;
  }): Promise<Result<SandboxMountSession, Error>> {
    const mintResult = await traceSandboxStartupPhase(
      "s3.mint_session",
      () =>
        mintSandboxMountSession({
          roleArn,
          bucket: this.bucket,
          prefixes: [{ prefix: target.s3Prefix, readOnly: target.readOnly }],
          kmsKeyArn,
          durationSeconds: this.sessionDurationSeconds,
          roleSessionName: buildSandboxMountRoleSessionName({
            workspaceId,
            target: target.nameTarget,
          }),
        }),
      { mount_point: target.sandboxMountPoint }
    );
    if (mintResult.isErr()) {
      childLogger.error(
        { err: mintResult.error, mountPoint: target.sandboxMountPoint },
        "S3 sandbox mount: session minting failed"
      );
      return mintResult;
    }

    const stagingRoot = stagingRootForProfile(target.mountProfile);
    const stageResult = await sandbox.execRoot(
      auth,
      buildAtomicStageCommand(
        credentialPathInRoot(stagingRoot, targetIndex),
        stagingRoot,
        target.mountProfile === "pod_state_replica" ? "dust-state" : "root"
      ),
      { stdin: buildCredentialProcessJson(mintResult.value) }
    );
    if (stageResult.isErr()) {
      return stageResult;
    }
    if (stageResult.value.exitCode !== 0) {
      return new Err(
        new Error(
          `S3 credential staging failed for ${target.sandboxMountPoint}: ${stageResult.value.stderr}`
        )
      );
    }
    return new Ok(mintResult.value);
  }

  /**
   * The shared head of setup and refreshCredential: the per-sandbox logger,
   * the mint inputs (role ARN + optional foundation CMK), and one freshly
   * minted, atomically staged session per target (concurrent — the mints are
   * independent). On the wake path this runs BEFORE any unmount, so a
   * sandbox whose staging succeeded can always be remounted.
   */
  private async mintAndStageSessions(
    auth: Authenticator,
    sandbox: SandboxResource
  ): Promise<
    Result<{ childLogger: Logger; sessions: SandboxMountSession[] }, Error>
  > {
    const workspaceId = auth.getNonNullableWorkspace().sId;
    const childLogger = logger.child({
      sandboxId: sandbox.sId,
      workspaceId,
      bucket: this.bucket,
      prefixes: this.targets.map((t) => t.s3Prefix),
    });

    const mintInputsResult = await this.resolveMintInputs(childLogger);
    if (mintInputsResult.isErr()) {
      return mintInputsResult;
    }
    const { roleArn, kmsKeyArn } = mintInputsResult.value;

    const sessionResults = await concurrentExecutor(
      this.targets.map((target, index) => ({ target, index })),
      ({ target, index }) =>
        this.mintAndStageSession({
          auth,
          sandbox,
          roleArn,
          kmsKeyArn,
          target,
          targetIndex: index,
          workspaceId,
          childLogger,
        }),
      { concurrency: this.targets.length }
    );
    const sessions: SandboxMountSession[] = [];
    for (const result of sessionResults) {
      if (result.isErr()) {
        childLogger.error(
          { err: result.error },
          "S3 sandbox mount: session minting or staging failed"
        );
        return result;
      }
      sessions.push(result.value);
    }
    return new Ok({ childLogger, sessions });
  }

  /**
   * Run one target's mount-s3 command (cold-start setup or wake remount, per
   * the context's phase) and interpret its exit: 126/127 is the
   * image-unavailability class (capability declared, binary missing) —
   * request sandbox recreation; any other nonzero exit surfaces the
   * daemon's stderr.
   */
  private async runMountCommand(
    ctx: S3MountOperationContext
  ): Promise<Result<void, Error>> {
    const { auth, sandbox, region, target, targetIndex, childLogger, phase } =
      ctx;
    const mountPoint = target.sandboxMountPoint;
    const duringWake = phase === "s3.remount";
    const execOpts =
      target.mountProfile === "pod_state_replica"
        ? // Replica targets carry their credential selection in argv (runuser
          // strips the environment).
          { timeoutMs: MOUNT_TIMEOUT_MS }
        : {
            envVars: workloadMountEnvVars(targetIndex),
            timeoutMs: MOUNT_TIMEOUT_MS,
          };

    const mountResult = await traceSandboxStartupPhase(
      phase,
      () =>
        sandbox.execRoot(
          auth,
          buildS3MountCommand({
            bucket: this.bucket,
            region,
            target,
            targetIndex,
          }),
          execOpts
        ),
      { mount_point: mountPoint }
    );
    if (mountResult.isErr()) {
      childLogger.error(
        { err: mountResult.error, mountPoint },
        "S3 sandbox mount: mount-s3 exec failed"
      );
      return mountResult;
    }
    if (mountResult.value.exitCode !== 0) {
      const { exitCode } = mountResult.value;
      if (exitCode === 126 || exitCode === 127) {
        childLogger.error(
          { mountPoint, exitCode },
          `mount-s3 unavailable${duringWake ? " during wake remount" : ""} despite the s3fuse capability — requesting sandbox recreation`
        );
        await sandbox.requestKill();
        return new Err(new S3MountToolUnavailableError(mountPoint, exitCode));
      }
      const msg = `mount-s3 exited with code ${exitCode} for ${mountPoint}${duringWake ? " during wake remount" : ""}: ${mountResult.value.stderr}`;
      childLogger.error({ stderr: mountResult.value.stderr, mountPoint }, msg);
      return new Err(new Error(msg));
    }
    return new Ok(undefined);
  }

  private async verifyMount(
    ctx: S3MountOperationContext
  ): Promise<Result<void, Error>> {
    const { auth, sandbox, target, childLogger, phase } = ctx;
    const mountPoint = target.sandboxMountPoint;
    const verifyResult = await sandbox.execRoot(
      auth,
      buildMountVerifyCommand(target)
    );
    if (verifyResult.isErr()) {
      return verifyResult;
    }
    if (verifyResult.value.exitCode !== 0) {
      const msg = `S3 mount verification failed for ${mountPoint}${phase === "s3.remount" ? " after wake remount" : ""}: ${verifyResult.value.stderr}`;
      childLogger.error({ stderr: verifyResult.value.stderr, mountPoint }, msg);
      return new Err(new Error(msg));
    }
    return new Ok(undefined);
  }

  async setup(
    auth: Authenticator,
    sandbox: SandboxResource,
    image: SandboxImage
  ): Promise<Result<void, Error>> {
    if (!image.hasCapability("s3fuse")) {
      return new Ok(undefined);
    }
    const { targets } = this;
    if (targets.length === 0) {
      return new Ok(undefined);
    }

    // 1. Staging roots, one per profile in use (root-owned for workload
    // targets; dust-state-owned for replica targets — the mounting user must
    // be able to read its credentials, the workload uid must not).
    for (const { path, owner } of STAGING_ROOTS.filter((root) =>
      targets.some((t) => stagingRootForProfile(t.mountProfile) === root.path)
    )) {
      const dirResult = await sandbox.execRoot(
        auth,
        rootCommand.exec("/usr/bin/install", [
          "-d",
          "-o",
          owner,
          "-g",
          owner,
          "-m",
          "700",
          path,
        ])
      );
      if (dirResult.isErr()) {
        return dirResult;
      }
      if (dirResult.value.exitCode !== 0) {
        return new Err(
          new Error(`Failed to create ${path}: ${dirResult.value.stderr}`)
        );
      }
    }

    // 2-3. Mint and stage one prefix-scoped session per target (one mint per
    // target per mount event, the per-target blast-radius model).
    const minted = await this.mintAndStageSessions(auth, sandbox);
    if (minted.isErr()) {
      return minted;
    }
    const { childLogger, sessions } = minted.value;

    // 4. Stage the generated AWS config per staging root in use.
    const region = fileStorageConfig.getAwsRegion();
    for (const { path: stagingRoot, owner } of STAGING_ROOTS) {
      const indicesInRoot = targets
        .map((target, index) => ({ target, index }))
        .filter(
          ({ target }) =>
            stagingRootForProfile(target.mountProfile) === stagingRoot
        )
        .map(({ index }) => index);
      if (indicesInRoot.length === 0) {
        continue;
      }
      const configStageResult = await sandbox.execRoot(
        auth,
        buildAtomicStageCommand(
          awsConfigPathInRoot(stagingRoot),
          stagingRoot,
          owner
        ),
        {
          stdin: buildAwsConfigFileContent({
            targetIndices: indicesInRoot,
            region,
            stagingRoot,
          }),
        }
      );
      if (configStageResult.isErr()) {
        return configStageResult;
      }
      if (configStageResult.value.exitCode !== 0) {
        return new Err(
          new Error(
            `Failed to stage the S3 mount AWS config under ${stagingRoot}: ${configStageResult.value.stderr}`
          )
        );
      }
    }

    // 5-7. Create mount directories, mount, verify, and symlink per target.
    const mountResults = await concurrentExecutor(
      targets.map((target, index) => ({ target, index })),
      async ({ target, index }) => {
        const ctx: S3MountOperationContext = {
          auth,
          sandbox,
          region,
          target,
          targetIndex: index,
          childLogger,
          phase: "s3.mount",
        };

        const mkdirResult = await sandbox.execRoot(
          auth,
          rootCommand.exec("/usr/bin/mkdir", ["-p", target.sandboxMountPoint])
        );
        if (mkdirResult.isErr()) {
          return mkdirResult;
        }
        if (mkdirResult.value.exitCode !== 0) {
          return new Err(
            new Error(
              `Failed to create mount point ${target.sandboxMountPoint}: ${mkdirResult.value.stderr}`
            )
          );
        }

        const mountResult = await this.runMountCommand(ctx);
        if (mountResult.isErr()) {
          return mountResult;
        }

        const verifyResult = await this.verifyMount(ctx);
        if (verifyResult.isErr()) {
          return verifyResult;
        }

        // Backward-compat symlink so old paths keep working.
        if (target.legacySandboxMountPoint) {
          const symlinkResult = await sandbox.execRoot(
            auth,
            rootCommand.exec("/usr/bin/ln", [
              "-sfn",
              target.sandboxMountPoint,
              target.legacySandboxMountPoint,
            ])
          );
          if (symlinkResult.isErr()) {
            // Non-fatal: canonical path works, old code hitting the legacy path will just fail.
            childLogger.warn(
              {
                err: symlinkResult.error,
                legacyMountPoint: target.legacySandboxMountPoint,
              },
              "S3 sandbox mount: legacy symlink failed (non-fatal)"
            );
          }
        }

        return new Ok(undefined);
      },
      { concurrency: targets.length }
    );

    const firstError = mountResults.find((r) => r.isErr());
    if (firstError) {
      childLogger.error({}, "S3 sandbox mount: one or more targets failed");
      return firstError;
    }

    const expirations = sessions.map((session) =>
      session.expiration.toISOString()
    );
    childLogger.info(
      { mountPoints: targets.map((t) => t.sandboxMountPoint), expirations },
      "S3 sandbox mount: all targets mounted successfully"
    );

    return new Ok(undefined);
  }

  /**
   * Wake path: the E0-locked remount ladder (the #22 annotation).
   *
   * Mountpoint never re-invokes credential_process after a snapshot restore,
   * and a credential-file swap alone never recovers an expired mount (E0,
   * #20 — live-proven with both candidate tools). So a credential refresh IS
   * a remount, per target: mint ONE FRESH session and stage it BEFORE any
   * unmount, then plain `umount` (with an `umount -l` fallback on EBUSY —
   * open fds make the plain form fail; the old daemon then keeps serving the
   * held fds and dual daemons coexist safely) → `mount-s3` → verify
   * (mountinfo + probe read) → retry the whole ladder exactly once.
   *
   * fd semantics (documented on the interface): files held open across the
   * wake do NOT survive — reads EIO and buffered writes are lost at close;
   * agent-facing semantics are "reopen files after wake". No daemon
   * supervision is needed against E2B session cleanup (E0-proven across
   * normal and abnormal session ends).
   */
  async refreshCredential(
    auth: Authenticator,
    sandbox: SandboxResource,
    image: SandboxImage
  ): Promise<Result<void, Error>> {
    if (!image.hasCapability("s3fuse")) {
      return new Ok(undefined);
    }
    const { targets } = this;
    if (targets.length === 0) {
      return new Ok(undefined);
    }

    // Fresh sessions are staged BEFORE any unmount so a sandbox whose
    // staging succeeds can always be remounted, even if the old mount is
    // wedged (staging never disturbs the running mount — the daemon reads
    // credentials at mount time only).
    const minted = await this.mintAndStageSessions(auth, sandbox);
    if (minted.isErr()) {
      return minted;
    }
    const { childLogger, sessions } = minted.value;

    // The remount ladders run concurrently — independent mount points, one
    // daemon each.
    const region = fileStorageConfig.getAwsRegion();
    const remountResults = await concurrentExecutor(
      targets.map((target, index) => ({ target, index })),
      ({ target, index }) =>
        this.remountTargetWithRetry({
          auth,
          sandbox,
          region,
          target,
          targetIndex: index,
          childLogger,
          phase: "s3.remount",
        }),
      { concurrency: targets.length }
    );
    const remountFailure = remountResults.find((result) => result.isErr());
    if (remountFailure?.isErr()) {
      childLogger.error(
        { err: remountFailure.error },
        "S3 sandbox mount: wake remount failed"
      );
      return remountFailure;
    }

    childLogger.info(
      {
        mountPoints: targets.map((t) => t.sandboxMountPoint),
        expirations: sessions.map((session) =>
          session.expiration.toISOString()
        ),
      },
      "S3 sandbox mount: fresh sessions staged and every mount remounted"
    );

    return new Ok(undefined);
  }

  /**
   * One full wake ladder for one target: umount (lazy fallback) → mount-s3 →
   * verify. The caller retries the whole ladder exactly once on failure —
   * E0's load-test hardening (one unattributable daemon death during the
   * holder cascade; verify + one retry closes that class).
   */
  private async remountTarget(
    ctx: S3MountOperationContext
  ): Promise<Result<void, Error>> {
    const { auth, sandbox, target, childLogger } = ctx;
    const mountPoint = target.sandboxMountPoint;

    // Plain umount first. Held fds make it fail EBUSY (exit 32); the lazy
    // form detaches the mount anyway, leaving the old daemon serving the held
    // fds while the remount at the same path rides a NEW daemon (dual daemons
    // coexist safely — E0 load-test on #20).
    const umountResult = await sandbox.execRoot(
      auth,
      rootCommand.exec("/usr/bin/umount", [mountPoint])
    );
    if (umountResult.isErr()) {
      return umountResult;
    }
    if (umountResult.value.exitCode !== 0) {
      // The #22 annotation words this fallback as "umount -l on EBUSY" — the
      // observed cause (held fds) — but the ladder deliberately falls back on
      // ANY plain-umount failure: the mountinfo arbitration below makes the
      // superset safe (already detached = benign continue, still attached =
      // error), while an EBUSY-only gate would turn any other transient
      // umount failure into a hard ladder failure.
      const lazyResult = await sandbox.execRoot(
        auth,
        rootCommand.exec("/usr/bin/umount", ["-l", mountPoint])
      );
      if (lazyResult.isErr()) {
        return lazyResult;
      }
      if (lazyResult.value.exitCode !== 0) {
        // Both unmount forms failed: benign iff the mount entry is already
        // gone (an interrupted earlier ladder — nothing to detach), fatal
        // while it is still attached.
        const stillMountedResult = await this.isMounted(
          auth,
          sandbox,
          mountPoint
        );
        if (stillMountedResult.isErr()) {
          return stillMountedResult;
        }
        if (stillMountedResult.value) {
          return new Err(
            new Error(
              `Could not unmount ${mountPoint} (plain umount exit ${umountResult.value.exitCode}, umount -l exit ${lazyResult.value.exitCode})`
            )
          );
        }
        childLogger.warn(
          { mountPoint },
          "S3 sandbox mount: wake found the mount already detached — remounting"
        );
      }
    }

    const mountResult = await this.runMountCommand(ctx);
    if (mountResult.isErr()) {
      return mountResult;
    }

    return this.verifyMount(ctx);
  }

  private async remountTargetWithRetry(
    ctx: S3MountOperationContext
  ): Promise<Result<void, Error>> {
    const first = await this.remountTarget(ctx);
    if (first.isOk()) {
      return first;
    }
    // The image-unavailability class is deterministic — the kill request the
    // ladder already issued (recreation on next access) is the only fix, and
    // a retry would only duplicate it.
    if (first.error instanceof S3MountToolUnavailableError) {
      return first;
    }
    ctx.childLogger.warn(
      { err: first.error, mountPoint: ctx.target.sandboxMountPoint },
      "S3 sandbox mount: wake remount ladder failed once — retrying once (E0 hardening)"
    );
    return this.remountTarget(ctx);
  }

  /** grep semantics: exit 0 = the mount entry is present, 1 = absent; anything else is an error. */
  private async isMounted(
    auth: Authenticator,
    sandbox: SandboxResource,
    mountPoint: string
  ): Promise<Result<boolean, Error>> {
    const result = await sandbox.execRoot(
      auth,
      rootCommand.exec("/usr/bin/grep", [
        "-F",
        ` ${mountPoint} `,
        "/proc/self/mountinfo",
      ])
    );
    if (result.isErr()) {
      return result;
    }
    const { exitCode } = result.value;
    if (exitCode === 0) {
      return new Ok(true);
    }
    if (exitCode === 1) {
      return new Ok(false);
    }
    return new Err(
      new Error(
        `Mountinfo check for ${mountPoint} exited with ${exitCode}: ${result.value.stderr}`
      )
    );
  }
}

/** Mount one target's prefix. Exported for testing (the GCS buildMountCommand precedent). */
export function buildS3MountCommand({
  bucket,
  region,
  target,
  targetIndex = 0,
}: {
  bucket: string;
  region: string;
  target: S3MountTarget;
  targetIndex?: number;
}): RootCommand {
  const { s3Prefix, sandboxMountPoint: mountPoint } = target;

  const commonFlags = [
    "--prefix",
    `${s3Prefix}/`,
    "--region",
    region,
    // Mountpoint defaults to mounting the WHOLE bucket; the prefix narrows the
    // mount to the target's namespace (defense-in-depth beside the session
    // policy's prefix scoping).
  ];

  switch (target.mountProfile) {
    case "workload": {
      // --allow-other lets the unprivileged sandbox users read the
      // root-mounted fs. --read-only is only defense-in-depth: the real write
      // protection is the read-only session scope (readOnly targets mint the
      // readOnly policy variant), not this flag. The AWS_CONFIG_FILE /
      // AWS_PROFILE pair selecting the staged profile rides execution env
      // (workloadMountEnvVars at the execRoot call site).
      const flags = [
        ...commonFlags,
        "--allow-other",
        "--file-mode",
        "666",
        "--dir-mode",
        "777",
      ];
      if (target.readOnly) {
        flags.push("--read-only");
      }
      return rootCommand.stderrToStdout(
        rootCommand.timeout(
          rootCommand.exec(MOUNT_S3_PATH, [bucket, mountPoint, ...flags]),
          MOUNT_TIMEOUT_MS / 1_000
        )
      );
    }

    case "pod_state_replica": {
      // Mounted AS dust-state (runuser): with no --allow-other, the FUSE layer
      // denies every uid but the mounting one — the kernel-enforced version of
      // "invisible to uid 1003" (the GCS pod_state_replica visibility model).
      // runuser strips the environment, so the credential selection rides
      // argv: /usr/bin/env (exec'd by runuser as dust-state) exports
      // AWS_CONFIG_FILE/AWS_PROFILE before mount-s3. Those point into the
      // dust-state-owned replica staging root.
      const flags = [...commonFlags, "--file-mode", "600", "--dir-mode", "700"];
      return rootCommand.stderrToStdout(
        rootCommand.timeout(
          rootCommand.exec("/usr/sbin/runuser", [
            "-u",
            "dust-state",
            "--",
            "/usr/bin/env",
            `AWS_CONFIG_FILE=${awsConfigPathInRoot(REPLICA_CREDENTIALS_DIRECTORY)}`,
            `AWS_PROFILE=${profileId(targetIndex)}`,
            MOUNT_S3_PATH,
            bucket,
            mountPoint,
            ...flags,
          ]),
          MOUNT_TIMEOUT_MS / 1_000
        )
      );
    }

    default:
      assertNever(target.mountProfile);
  }
}

/**
 * Verify a mount: the mountinfo entry proves the FUSE mount is attached, and
 * the probe listing forces a real request through the daemon with the staged
 * credentials — exercising the session policy's ListBucket condition. A
 * positive listing shows the prefix is reachable, NOT that the scope is
 * bounded (only E1's negative battery proves containment). It does NOT
 * exercise the KMS pair: a listing makes no kms call, so write-path crypto
 * is only proven by E4's live mount test. Replica mounts are invisible to
 * root, so their probe runs as dust-state (the mountinfo grep stays root —
 * kernel state is world-readable).
 */
function buildMountVerifyCommand(target: S3MountTarget): RootCommand {
  const { sandboxMountPoint: mountPoint, mountProfile } = target;
  const probe =
    mountProfile === "pod_state_replica"
      ? rootCommand.exec("/usr/sbin/runuser", [
          "-u",
          "dust-state",
          "--",
          "/usr/bin/ls",
          mountPoint,
        ])
      : rootCommand.exec("/usr/bin/ls", [mountPoint]);
  return rootCommand.and([
    rootCommand.exec("/usr/bin/grep", [
      "-F",
      ` ${mountPoint} `,
      "/proc/self/mountinfo",
    ]),
    probe,
  ]);
}
