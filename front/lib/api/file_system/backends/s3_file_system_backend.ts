import type { S3MountTarget } from "@app/lib/api/file_system/sandbox/s3_sandbox_mount_adapter";
import { S3SandboxMountAdapter } from "@app/lib/api/file_system/sandbox/s3_sandbox_mount_adapter";
import type { SandboxMountAdapter } from "@app/lib/api/file_system/sandbox/sandbox_mount_adapter";
import type {
  FileSystemMount,
  SandboxOnlyMount,
} from "@app/lib/api/file_system/types";
import { DustFileSystemError } from "@app/lib/api/file_system/types";
import fileStorageConfig from "@app/lib/file_storage/config";
import type {
  FileSystemDirectoryEntry,
  FileSystemEntry,
} from "@app/types/api/file_system/types";
import { Err, type Result } from "@app/types/shared/result";
import { assertNever } from "@app/types/shared/utils/assert_never";
import type { Readable } from "stream";

import type { FileSystemBackend } from "./file_system_backend";

/**
 * S3-backed FileSystemBackend — DORMANT in production (E2 #22; capability
 * registered E4 #24).
 *
 * Only the sandbox MOUNT plane is real today: `createSandboxAdapter` builds
 * the S3 mount adapter (Mountpoint-for-S3 mounts of the private-uploads
 * bucket, gated on the image's `s3fuse` capability — registered on dust-base
 * since E4/#24's dual-tool image). Production never reaches this class: the
 * tree still instantiates the GCS backend at its factory sites, which is the
 * only reason the adapter stays dormant post-E4.
 *
 * The DATA plane is deliberately unwired: DustFileSystem still instantiates
 * the GCS backend at its factory sites, and that backend's data plane already
 * rides the S3-capable file_storage abstraction (STORAGE_BACKEND=s3 is live).
 * Migrating the tree layer to this backend is a later, deliberate cutover —
 * until then every data method fails loudly rather than pretending.
 */
export class S3FileSystemBackend implements FileSystemBackend {
  constructor(private readonly workspaceId: string) {}

  /** S3 prefix for a mount's root, no trailing slash (session-policy + mount-s3 --prefix source). */
  private mountRootS3Prefix(mount: FileSystemMount): string {
    switch (mount.kind) {
      case "conversation":
        return `w/${this.workspaceId}/conversations/${mount.id}/files`;

      case "pod":
        return `w/${this.workspaceId}/pods/${mount.id}/files`;

      default:
        assertNever(mount.kind);
    }
  }

  private sandboxOnlyMountS3Prefix(mount: SandboxOnlyMount): string {
    switch (mount.kind) {
      case "pod_sandbox_functions":
        return `w/${this.workspaceId}/pods/${mount.id}/sandbox-functions`;

      case "pod_state":
        return `w/${this.workspaceId}/pods/${mount.id}/state`;

      default:
        assertNever(mount.kind);
    }
  }

  private sandboxOnlyMountProfile(
    mount: SandboxOnlyMount
  ): S3MountTarget["mountProfile"] {
    switch (mount.kind) {
      case "pod_sandbox_functions":
        return "workload";

      case "pod_state":
        // Unreachable at runtime: createSandboxAdapter filters pod_state out
        // (the E5 disposition — the state replica rides litestream's native
        // s3 driver, no FUSE mount). Kept only so the switch stays total.
        return "workload";

      default:
        assertNever(mount.kind);
    }
  }

  createSandboxAdapter(
    mounts: ReadonlyArray<FileSystemMount>,
    sandboxOnlyMounts: ReadonlyArray<SandboxOnlyMount> = []
  ): SandboxMountAdapter {
    const bucket = fileStorageConfig.getPrivateUploadsBucket();
    // E5 (#25) replica-mount disposition: S3-path pods do NOT FUSE-mount the
    // state replica — the pod-state arm replicates through litestream's
    // native s3 driver (db.ts), so a rw FUSE mount here would be an unused
    // attack surface and one more session. The GCS adapter keeps mounting it
    // for GCS-path pods and for the S3 arm's pre-E5 restore fallback.
    const mountedSandboxOnlyMounts = sandboxOnlyMounts.filter(
      (mount) => mount.kind !== "pod_state"
    );
    const targets: S3MountTarget[] = [
      ...mounts.map(
        (mount): S3MountTarget => ({
          s3Prefix: this.mountRootS3Prefix(mount),
          sandboxMountPoint: mount.sandboxMountPoint,
          legacySandboxMountPoint: mount.legacySandboxMountPoint,
          // Conversation and pod mounts are always read+write by the time
          // they reach the adapter (the factories only build mounts the
          // caller can write).
          readOnly: false,
          mountProfile: "workload",
          nameTarget: { kind: mount.kind, id: mount.id },
        })
      ),
      ...mountedSandboxOnlyMounts.map(
        (mount): S3MountTarget => ({
          s3Prefix: this.sandboxOnlyMountS3Prefix(mount),
          sandboxMountPoint: mount.sandboxMountPoint,
          legacySandboxMountPoint: null,
          readOnly: mount.readOnly,
          mountProfile: this.sandboxOnlyMountProfile(mount),
          nameTarget: { kind: mount.kind, id: mount.id },
        })
      ),
    ];

    return new S3SandboxMountAdapter(bucket, targets);
  }

  // -------------------------------------------------------------------------
  // Data plane: deferred (see the class doc). Every method fails loudly;
  // nothing routes here until the tree-layer cutover.
  // -------------------------------------------------------------------------

  private unwiredError(method: string): DustFileSystemError {
    return new DustFileSystemError(
      "internal",
      `S3FileSystemBackend.${method} is not wired: the S3 data plane is deferred to the file-system S3 cutover (post-E4). ` +
        `The tree layer still uses the GCS backend, whose data plane rides the S3-capable storage abstraction.`
    );
  }

  async list(
    scopedPath: string,
    opts?: { maxFiles?: number; includeProcessed?: boolean }
  ): Promise<Result<FileSystemEntry[], DustFileSystemError>> {
    return new Err(this.unwiredError("list"));
  }

  async read(
    scopedPath: string
  ): Promise<Result<Readable | null, DustFileSystemError>> {
    return new Err(this.unwiredError("read"));
  }

  async stat(
    scopedPath: string
  ): Promise<
    Result<
      { contentType: string; sizeBytes: number } | null,
      DustFileSystemError
    >
  > {
    return new Err(this.unwiredError("stat"));
  }

  async exists(
    scopedPath: string
  ): Promise<Result<boolean, DustFileSystemError>> {
    return new Err(this.unwiredError("exists"));
  }

  async write(
    scopedPath: string,
    content: Buffer | string | Readable,
    contentType: string
  ): Promise<Result<void, DustFileSystemError>> {
    return new Err(this.unwiredError("write"));
  }

  async mkdir(
    scopedPath: string
  ): Promise<Result<FileSystemDirectoryEntry, DustFileSystemError>> {
    return new Err(this.unwiredError("mkdir"));
  }

  async delete(
    scopedPath: string,
    opts?: { ignoreNotFound?: boolean }
  ): Promise<Result<void, DustFileSystemError>> {
    return new Err(this.unwiredError("delete"));
  }

  async copy({
    src,
    dest,
  }: {
    src: string;
    dest: string;
  }): Promise<Result<void, DustFileSystemError>> {
    return new Err(this.unwiredError("copy"));
  }

  async getDownloadUrl(
    scopedPath: string,
    opts?: { expiresInMs?: number; fileName?: string }
  ): Promise<Result<string, DustFileSystemError>> {
    return new Err(this.unwiredError("getDownloadUrl"));
  }
}
