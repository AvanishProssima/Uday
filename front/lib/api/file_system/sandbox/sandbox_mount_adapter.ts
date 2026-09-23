import type { SandboxImage } from "@app/lib/api/sandbox/image/sandbox_image";
import type { Authenticator } from "@app/lib/auth";
import type { SandboxResource } from "@app/lib/resources/sandbox_resource";
import type { Result } from "@app/types/shared/result";

/**
 * Abstracts storage-backend-specific logic for mounting a file system into a sandbox.
 * Always produced by `FileSystemBackend.createSandboxAdapter(mounts)` so the adapter
 * carries all backend-specific context internally. Callers never touch storage paths.
 */
export interface SandboxMountAdapter {
  /**
   * Full mount sequence: mint credentials, stage them in the sandbox, create mount
   * directories, run the mount tool for each target, and create backward-compat
   * symlinks. The exact steps are backend-specific (e.g. the GCS adapter also
   * starts its credential broker).
   *
   * Returns `Ok(undefined)` when the image does not support the required capability.
   */
  setup(
    auth: Authenticator,
    sandbox: SandboxResource,
    image: SandboxImage
  ): Promise<Result<void, Error>>;

  /**
   * Refresh the sandbox's storage credentials on wake. Per-adapter contract:
   *
   * - GCS: atomically replaces the per-mount token files; the credential
   *   broker serves them on the next request. No remount.
   * - S3 (E0-verified contract, #22): Mountpoint never re-reads credentials
   *   after a snapshot restore, so this is a full REMOUNT per target — stage
   *   fresh sessions, umount (umount -l fallback on EBUSY), mount-s3, verify
   *   (mountinfo + probe read), retry once. Files held open across the wake
   *   do NOT survive: reads error EIO and buffered writes are lost at close —
   *   agent-facing semantics are "reopen files after wake".
   */
  refreshCredential(
    auth: Authenticator,
    sandbox: SandboxResource,
    image: SandboxImage
  ): Promise<Result<void, Error>>;
}
