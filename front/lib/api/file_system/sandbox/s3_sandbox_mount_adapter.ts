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
 * Root-owned staging directory for S3 mount credentials and the generated AWS
 * config (the /run/dust-gcs pattern; tmpfs, recreated on cold start and
 * preserved across betaPause snapshot/restore — E0-verified on #20).
 */
const CREDENTIALS_DIRECTORY = "/run/dust-s3-sbx";
const AWS_CONFIG_FILE_PATH = `${CREDENTIALS_DIRECTORY}/aws-config`;
const MOUNT_S3_PATH = "/usr/bin/mount-s3";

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

function credentialPath(index: number): string {
  return `${CREDENTIALS_DIRECTORY}/mount-${index}.json`;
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
 *   `--allow-other`, restrictive modes.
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
 * One AWS config file for every target of the sandbox: each profile points at
 * its staged credential file through a credential_process cat, so mount-s3
 * resolves credentials per mount without any HTTP broker (the GCS token server
 * is gcsfuse-specific; Mountpoint reads a creds file at mount time only).
 */
function buildAwsConfigFileContent({
  targetCount,
  region,
}: {
  targetCount: number;
  region: string;
}): string {
  const profiles = [];
  for (let i = 0; i < targetCount; i++) {
    profiles.push(
      `[profile ${profileId(i)}]\n` +
        `region = ${region}\n` +
        `credential_process = /usr/bin/cat ${credentialPath(i)}`
    );
  }
  return profiles.join("\n\n") + "\n";
}

/**
 * Atomically stage a root-owned 0600 payload at `destinationPath`, reading the
 * content from stdin so it never appears in argv, shell history, or provider
 * command tracing. mktemp + cat + mv under a umask — the /run/dust-gcs
 * token-writer pattern E0 proved (scripts/e0-setup.sh).
 *
 * `destinationPath` is always an adapter-constructed literal under
 * CREDENTIALS_DIRECTORY — never workload-influenced.
 */
function buildAtomicStageCommand(destinationPath: string): RootCommand {
  return rootCommand.unsafeShell(
    [
      "set -euo pipefail; umask 077;",
      `tmp="$(/usr/bin/mktemp ${CREDENTIALS_DIRECTORY}/.stage.XXXXXX)"`,
      `trap '/usr/bin/rm -f -- "$tmp"' EXIT`,
      `/usr/bin/cat > "$tmp"`,
      `/usr/bin/chown root:root "$tmp"`,
      `/usr/bin/chmod 600 "$tmp"`,
      `/usr/bin/mv -f -- "$tmp" ${destinationPath}`,
      "trap - EXIT",
    ].join(" "),
    `Atomically stage a root-owned 0600 S3 mount payload at ${destinationPath} (mktemp + cat-from-stdin + mv, the /run/dust-gcs token-writer pattern)`
  );
}

/** Environment selecting the per-target profile inside the staged AWS config. */
function mountEnvVars(targetIndex: number): Record<string, string> {
  return {
    AWS_CONFIG_FILE: AWS_CONFIG_FILE_PATH,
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
 * staged as root-owned 0600 files under CREDENTIALS_DIRECTORY and consumed at
 * mount time only through a generated AWS config file; there is no broker
 * process and no network listener (Mountpoint never re-reads credentials after
 * mount — E0-verified — so the wake path is a full remount, see
 * refreshCredential).
 *
 * DORMANT by design until E4 (#24): no production image declares the s3fuse
 * capability, so `setup` and `refreshCredential` no-op on every sandbox that
 * exists today. Capability gating is the only prod safety until mount-s3
 * actually ships in an image.
 */
export class S3SandboxMountAdapter implements SandboxMountAdapter {
  constructor(
    private readonly bucket: string,
    private readonly targets: ReadonlyArray<S3MountTarget>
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
   * and the adapter stays testable without KMS).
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
   * Mint one target's session and stage it atomically. The session payload
   * rides stdin into the root-owned writer (never argv or logs).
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

    const stageResult = await sandbox.execRoot(
      auth,
      buildAtomicStageCommand(credentialPath(targetIndex)),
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

  async setup(
    auth: Authenticator,
    sandbox: SandboxResource,
    image: SandboxImage
  ): Promise<Result<void, Error>> {
    if (!image.hasCapability("s3fuse")) {
      return new Ok(undefined);
    }
    const { bucket, targets } = this;
    if (targets.length === 0) {
      return new Ok(undefined);
    }

    const workspaceId = auth.getNonNullableWorkspace().sId;
    const childLogger = logger.child({
      sandboxId: sandbox.sId,
      workspaceId,
      bucket,
      prefixes: targets.map((t) => t.s3Prefix),
    });

    // 1. Root-owned staging directory for credentials and the AWS config.
    const dirResult = await sandbox.execRoot(
      auth,
      rootCommand.exec("/usr/bin/install", [
        "-d",
        "-o",
        "root",
        "-g",
        "root",
        "-m",
        "700",
        CREDENTIALS_DIRECTORY,
      ])
    );
    if (dirResult.isErr()) {
      return dirResult;
    }
    if (dirResult.value.exitCode !== 0) {
      return new Err(
        new Error(
          `Failed to create ${CREDENTIALS_DIRECTORY}: ${dirResult.value.stderr}`
        )
      );
    }

    // 2-3. Mint and stage one prefix-scoped session per target (one mint per
    // target per mount event, the per-target blast-radius model).
    const mintInputsResult = await this.resolveMintInputs(childLogger);
    if (mintInputsResult.isErr()) {
      return mintInputsResult;
    }
    const { roleArn, kmsKeyArn } = mintInputsResult.value;

    const sessionResults = await concurrentExecutor(
      targets.map((target, index) => ({ target, index })),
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
      { concurrency: targets.length }
    );
    const mintFailure = sessionResults.find((result) => result.isErr());
    if (mintFailure?.isErr()) {
      return mintFailure;
    }

    // 4. Stage the generated AWS config (one file, one profile per target).
    const region = fileStorageConfig.getAwsRegion();
    const configStageResult = await sandbox.execRoot(
      auth,
      buildAtomicStageCommand(AWS_CONFIG_FILE_PATH),
      {
        stdin: buildAwsConfigFileContent({
          targetCount: targets.length,
          region,
        }),
      }
    );
    if (configStageResult.isErr()) {
      return configStageResult;
    }
    if (configStageResult.value.exitCode !== 0) {
      return new Err(
        new Error(
          `Failed to stage the S3 mount AWS config: ${configStageResult.value.stderr}`
        )
      );
    }

    // 5-7. Create mount directories, mount, verify, and symlink per target.
    const mountResults = await concurrentExecutor(
      targets.map((target, index) => ({ target, index })),
      async ({ target, index }) => {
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

        const mountResult = await traceSandboxStartupPhase(
          "s3.mount",
          () =>
            sandbox.execRoot(
              auth,
              buildS3MountCommand({
                bucket,
                region,
                target,
                targetIndex: index,
              }),
              {
                envVars: mountEnvVars(index),
                timeoutMs: MOUNT_TIMEOUT_MS,
              }
            ),
          { mount_point: target.sandboxMountPoint }
        );
        if (mountResult.isErr()) {
          childLogger.error(
            { err: mountResult.error, mountPoint: target.sandboxMountPoint },
            "S3 sandbox mount: mount-s3 exec failed"
          );
          return mountResult;
        }
        if (mountResult.value.exitCode !== 0) {
          if (
            mountResult.value.exitCode === 126 ||
            mountResult.value.exitCode === 127
          ) {
            childLogger.error(
              {
                mountPoint: target.sandboxMountPoint,
                exitCode: mountResult.value.exitCode,
              },
              "S3 sandbox mount: mount-s3 unavailable despite the s3fuse capability — requesting sandbox recreation"
            );
            await sandbox.requestKill();
            return new Err(
              new S3MountToolUnavailableError(
                target.sandboxMountPoint,
                mountResult.value.exitCode
              )
            );
          }
          const msg = `mount-s3 exited with code ${mountResult.value.exitCode} for ${target.sandboxMountPoint}: ${mountResult.value.stderr}`;
          childLogger.error(
            {
              stderr: mountResult.value.stderr,
              mountPoint: target.sandboxMountPoint,
            },
            msg
          );
          return new Err(new Error(msg));
        }

        // Verify the mount is attached AND serving real S3 traffic: the
        // mountinfo entry proves the FUSE mount; the probe listing forces a
        // request through the daemon, exercising credentials, session policy,
        // and the KMS intersection end-to-end before the sandbox is handed
        // over.
        const verifyResult = await sandbox.execRoot(
          auth,
          buildMountVerifyCommand(target.sandboxMountPoint)
        );
        if (verifyResult.isErr()) {
          return verifyResult;
        }
        if (verifyResult.value.exitCode !== 0) {
          const msg = `S3 mount verification failed for ${target.sandboxMountPoint}: ${verifyResult.value.stderr}`;
          childLogger.error(
            {
              stderr: verifyResult.value.stderr,
              mountPoint: target.sandboxMountPoint,
            },
            msg
          );
          return new Err(new Error(msg));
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

    const expirations = sessionResults
      .map((result) =>
        result.isOk() ? result.value.expiration.toISOString() : null
      )
      .filter((value): value is string => value !== null);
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

    const workspaceId = auth.getNonNullableWorkspace().sId;
    const childLogger = logger.child({
      sandboxId: sandbox.sId,
      workspaceId,
      prefixes: targets.map((t) => t.s3Prefix),
    });

    const mintInputsResult = await this.resolveMintInputs(childLogger);
    if (mintInputsResult.isErr()) {
      return mintInputsResult;
    }
    const { roleArn, kmsKeyArn } = mintInputsResult.value;

    // Fresh sessions are staged BEFORE any unmount so a sandbox whose
    // staging succeeds can always be remounted, even if the old mount is
    // wedged (staging never disturbs the running mount — the daemon reads
    // credentials at mount time only).
    const stageResults = await concurrentExecutor(
      targets.map((target, index) => ({ target, index })),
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
      { concurrency: targets.length }
    );
    const stageFailure = stageResults.find((result) => result.isErr());
    if (stageFailure?.isErr()) {
      childLogger.error(
        { err: stageFailure.error },
        "S3 sandbox mount: credential restage failed"
      );
      return stageFailure;
    }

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
        expirations: stageResults.map((result) =>
          result.isOk() ? result.value.expiration.toISOString() : null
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
  private async remountTarget({
    auth,
    sandbox,
    region,
    target,
    targetIndex,
    childLogger,
  }: {
    auth: Authenticator;
    sandbox: SandboxResource;
    region: string;
    target: S3MountTarget;
    targetIndex: number;
    childLogger: Logger;
  }): Promise<Result<void, Error>> {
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

    const mountResult = await traceSandboxStartupPhase(
      "s3.remount",
      () =>
        sandbox.execRoot(
          auth,
          buildS3MountCommand({
            bucket: this.bucket,
            region,
            target,
            targetIndex,
          }),
          {
            envVars: mountEnvVars(targetIndex),
            timeoutMs: MOUNT_TIMEOUT_MS,
          }
        ),
      { mount_point: mountPoint }
    );
    if (mountResult.isErr()) {
      return mountResult;
    }
    if (mountResult.value.exitCode !== 0) {
      if (
        mountResult.value.exitCode === 126 ||
        mountResult.value.exitCode === 127
      ) {
        childLogger.error(
          { mountPoint, exitCode: mountResult.value.exitCode },
          "S3 sandbox mount: mount-s3 unavailable during wake remount despite the s3fuse capability — requesting sandbox recreation"
        );
        await sandbox.requestKill();
        return new Err(
          new S3MountToolUnavailableError(
            mountPoint,
            mountResult.value.exitCode
          )
        );
      }
      return new Err(
        new Error(
          `mount-s3 exited with code ${mountResult.value.exitCode} for ${mountPoint} during wake remount: ${mountResult.value.stderr}`
        )
      );
    }

    const verifyResult = await sandbox.execRoot(
      auth,
      buildMountVerifyCommand(mountPoint)
    );
    if (verifyResult.isErr()) {
      return verifyResult;
    }
    if (verifyResult.value.exitCode !== 0) {
      return new Err(
        new Error(
          `S3 mount verification failed for ${mountPoint} after wake remount: ${verifyResult.value.stderr}`
        )
      );
    }
    return new Ok(undefined);
  }

  private async remountTargetWithRetry(args: {
    auth: Authenticator;
    sandbox: SandboxResource;
    region: string;
    target: S3MountTarget;
    targetIndex: number;
    childLogger: Logger;
  }): Promise<Result<void, Error>> {
    const first = await this.remountTarget(args);
    if (first.isOk()) {
      return first;
    }
    // The image-unavailability class is deterministic — the kill request the
    // ladder already issued (recreation on next access) is the only fix, and
    // a retry would only duplicate it.
    if (first.error instanceof S3MountToolUnavailableError) {
      return first;
    }
    args.childLogger.warn(
      { err: first.error, mountPoint: args.target.sandboxMountPoint },
      "S3 sandbox mount: wake remount ladder failed once — retrying once (E0 hardening)"
    );
    return this.remountTarget(args);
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

  // The AWS_CONFIG_FILE/AWS_PROFILE pair selecting this target's staged
  // profile is passed as execution env (mountEnvVars), not baked here.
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
      // readOnly policy variant), not this flag.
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
      const flags = [...commonFlags, "--file-mode", "600", "--dir-mode", "700"];
      return rootCommand.stderrToStdout(
        rootCommand.timeout(
          rootCommand.exec("/usr/sbin/runuser", [
            "-u",
            "dust-state",
            "--",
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
 * the listing forces a real request through the daemon (credentials + session
 * policy + KMS intersection) instead of trusting the mount syscall alone.
 */
function buildMountVerifyCommand(mountPoint: string): RootCommand {
  return rootCommand.and([
    rootCommand.exec("/usr/bin/grep", [
      "-F",
      ` ${mountPoint} `,
      "/proc/self/mountinfo",
    ]),
    rootCommand.exec("/usr/bin/ls", [mountPoint]),
  ]);
}
