import type { StorageAPIError } from "@app/lib/file_storage/types";

import type { AllSupportedFileContentType } from "@app/types/files";
import type { Result } from "@app/types/shared/result";
import type formidable from "formidable";
import type { Readable, Writable } from "stream";

/**
 * Provider-neutral object-storage abstraction (GCS today, S3 next).
 *
 * This is the "shallow" layer: it mirrors the public surface of the original
 * `FileStorage` class 1:1, including a polymorphic {@link StorageBackend.file}
 * handle, so that the ~42 existing `.file()` callers compile unchanged whether
 * `STORAGE_BACKEND` resolves to `gcs` or `s3`. The deep rewrite (collapsing
 * callers onto direct backend methods) is deferred to a follow-up.
 *
 * Type-safety approach: {@link StorageFileHandle} exposes exactly the method
 * set the call sites actually use (verified by audit: `name`, `delete`, `save`,
 * `download`, `createReadStream`, `createWriteStream`, `exists`, `getMetadata`,
 * `copy`, `publicUrl`). The native GCS `File` satisfies this structurally, and
 * {@link S3FileHandle} (in `s3.ts`) implements it via AWS SDK v3 commands.
 */

// Re-exported from index.ts for external consumers; declared there to keep the
// GCS implementation's existing local type in one place. See index.ts.
export type RawContentUpload = {
  content: string;
  contentType: AllSupportedFileContentType;
  filePath: string;
};

/**
 * Provider-neutral per-file handle, returned by {@link StorageBackend.file}.
 *
 * Designed as a structural supertype of the native GCS `File`: every method
 * signature accepts the option shapes the call sites pass today (resumable,
 * chunkSize, contentType, ignoreNotFound, contentType on save, publicUrl with
 * no args). Backends implement this with their own SDK primitives — see
 * `GCSStorageBackend.file` (returns the native GCS `File` directly) and
 * `S3FileHandle` in `s3.ts`.
 */
export interface StorageFileHandle {
  /** Object key (path within the bucket). */
  readonly name: string;

  // `unknown` (not `void`) because the native GCS File returns a tuple from
  // these methods and S3 returns void; both satisfy `Promise<unknown>`, and
  // no caller reads the resolved value.
  delete(opts?: { ignoreNotFound?: boolean }): Promise<unknown>;
  save(
    data: Buffer | string,
    opts?: {
      contentType?: string;
      resumable?: boolean;
      // Mirrors GCS SaveOptions.preconditionOpts for the create-only path.
      preconditionOpts?: { ifGenerationMatch?: number };
    }
  ): Promise<unknown>;
  // Mirrors GCS File.download()/exists() tuple return; the second element is
  // unused at every audited call site.
  download(): Promise<[Buffer]>;
  createReadStream(opts?: {
    // GCS accepts a boolean for verification; S3 ignores it.
    userProject?: string;
    validation?: boolean;
  }): Readable;
  createWriteStream(opts?: {
    contentType?: string;
    resumable?: boolean;
    chunkSize?: number;
    metadata?: { contentType?: string };
  }): Writable;
  exists(): Promise<[boolean]>;
  // Tuple return per GCS (2 elements: [metadata, apiResponse]); only the first
  // is read by callers. {@link StorageFileMetadata} carries the common fields
  // callers index dynamically plus an index signature so both the native GCS
  // FileMetadata and S3's plain object satisfy it.
  getMetadata(): Promise<[StorageFileMetadata, unknown]>;
  copy(destination: StorageFileHandle | string): Promise<unknown>;
  // Typed non-throwing configuration outcome: `null` when the backend has no
  // public-delivery URL configured (S3 with S3_PUBLIC_BASE_URL unset — GCS
  // always has one). Callers branch on the null instead of catching the error
  // this used to throw, so unrelated application errors cannot be silently
  // swallowed by a fallback (C7, issue #50).
  publicUrl(): string | null;
}

/**
 * Provider-neutral object metadata returned by listing methods.
 *
 * `generation`/`updated` are strings to match what GCS hands back via its
 * untyped metadata object (and what the listing callers coerce via
 * `isString(...)`); S3 surfaces them as `versionId`/`LastModified` which map
 * cleanly to strings.
 */
export interface StorageFile {
  readonly name: string;
  readonly generation?: string;
  readonly updated?: string;
  readonly contentType?: string;
  readonly size?: number;
}

/**
 * Per-object metadata returned by {@link StorageFileHandle.getMetadata}.
 *
 * Carries an index signature so the native GCS `FileMetadata` (typed fields)
 * and S3's plain object both satisfy it; callers index it dynamically
 * (`metadata.contentType`, `metadata.size`, `metadata.generation`,
 * `metadata.updated`). Field values are loosely typed (`unknown`) — callers
 * coerce with `typeof` / `isString(...)` as the GCS path always has.
 */
export interface StorageFileMetadata {
  contentType?: unknown;
  size?: unknown;
  generation?: unknown;
  updated?: unknown;
  [key: string]: unknown;
}

export interface FileMetadata {
  contentType?: string;
  size?: number;
  updated?: string;
}

/**
 * Identifies the server-side copy mechanism a {@link StorageBackend} uses, so
 * that {@link StorageBackend.copyFile} can decide between an efficient
 * same-provider native copy and a portable cross-provider fallback **without
 * `instanceof` checks** on concrete backend classes.
 *
 * A native server-side copy is only safe/possible when the source and
 * destination share the same `copyProtocol`: GCS copies within GCS via the
 * `rewrite`/`copy` API; S3 copies within S3 via `CopyObject`. When the
 * protocols differ (e.g. a GCS source copying to an S3 destination, as happens
 * during the AWS migration), {@link StorageBackend.copyFile} falls back to the
 * portable fetch-source-buffer + save-destination path, which works across any
 * pair of backends.
 *
 * Add a new literal here when a new backend lands; the exhaustive comparisons
 * in `copyFile` then extend naturally.
 */
export type CopyProtocol = "gcs" | "s3";

/**
 * Provider-neutral object-storage backend.
 *
 * Bucket-level operations (upload, fetch, signed url, copy, delete-by-prefix,
 * list versions, etc.) plus a {@link file} handle factory for the stream /
 * metadata / copy call sites that still operate on a per-file handle.
 *
 * `copyFile` keeps its `destinationStorage` parameter: one call site
 * (`front/lib/utils/files.ts:16`) performs a genuine cross-bucket copy and
 * relies on passing a distinct destination backend.
 */
export interface StorageBackend {
  /** Bucket name (GCS bucket name / S3 bucket name). */
  readonly name: string;

  /**
   * The server-side copy mechanism this backend uses. {@link copyFile} compares
   * the source's and destination's `copyProtocol` to choose a native copy (same
   * protocol) over the portable fetch+save fallback (different protocol),
   * without coupling to concrete backend classes. See {@link CopyProtocol}.
   */
  readonly copyProtocol: CopyProtocol;

  /**
   * Returns a handle for a single object. Used by the ~42 stream/metadata/copy
   * call sites that operate on one object; the direct methods below are the
   * preferred surface for new code.
   */
  file(filename: string): StorageFileHandle;

  // ---- Upload ---------------------------------------------------------------

  uploadFileToBucket(file: formidable.File, destPath: string): Promise<void>;

  uploadBufferToBucket(args: {
    buffer: Buffer;
    contentType: AllSupportedFileContentType;
    filePath: string;
  }): Promise<void>;

  uploadRawContentToBucket(args: RawContentUpload): Promise<void>;

  // Create-only: fail if the object already exists.
  uploadSmallRawContentToBucketAsNewFile(args: RawContentUpload): Promise<void>;

  // ---- Download -------------------------------------------------------------

  fetchFileContent(filePath: string): Promise<string>;
  fetchFileBuffer(filePath: string): Promise<Uint8Array>;

  // ---- Signed URL -----------------------------------------------------------

  getSignedUrl(
    filename: string,
    opts?: {
      expirationDelayMs?: number;
      promptSaveAs?: string;
    }
  ): Promise<string>;

  // ---- Listing --------------------------------------------------------------

  getFiles(args: {
    prefix?: string;
    maxResults: number;
  }): Promise<StorageFile[]>;

  getAllFilesByPrefix(args: {
    prefix: string;
    pageSize?: number;
  }): Promise<{ files: StorageFile[]; pageFetchCount: number }>;

  getSortedFileVersions(args: {
    filePath: string;
    maxResults?: number;
  }): Promise<Result<StorageFile[], Error>>;

  // ---- Metadata -------------------------------------------------------------

  getFileContentType(
    filename: string
  ): Promise<Result<string | undefined, StorageAPIError>>;

  // ---- Delete / copy --------------------------------------------------------

  delete(filePath: string, opts?: { ignoreNotFound?: boolean }): Promise<void>;

  /**
   * Delete a single, specific historical version of an object by its
   * version identifier — `generation` on GCS, `VersionId` on S3.
   *
   * Unlike {@link delete} (which deletes by path and, on S3, can create a
   * delete marker that hides every version), this targets exactly one
   * version and leaves the object's other versions — including the current
   * one — intact. This is the safe primitive for "revert then prune the two
   * obsolete versions" flows, where a path-only delete would also remove the
   * just-restored current version. See {@link delete} for the path-only form.
   */
  deleteVersion(
    filePath: string,
    generation: string,
    opts?: { ignoreNotFound?: boolean }
  ): Promise<void>;

  copyFile(
    srcPath: string,
    destPath: string,
    destinationStorage?: StorageBackend,
    opts?: { sourceGeneration?: string }
  ): Promise<void>;

  deleteByPrefix(prefix: string): Promise<void>;

  // ---- Direct handle-free operations (preferred for new code) ---------------
  //
  // These exist so that the SDK-bypass sites in front/temporal/* can call the
  // backend directly instead of constructing a native Storage() client. The
  // ~42 legacy `.file()` call sites are left untouched (shallow approach).

  exists(filePath: string): Promise<boolean>;
  stat(filePath: string): Promise<FileMetadata>;
  readStream(filePath: string): Promise<Readable>;
  writeStream(
    filePath: string,
    opts?: {
      contentType?: string;
      resumable?: boolean;
      chunkSize?: number;
    }
  ): Promise<Writable>;
  save(
    filePath: string,
    data: Buffer,
    opts?: { contentType?: string }
  ): Promise<void>;
}
