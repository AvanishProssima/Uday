export type {
  CopyProtocol,
  FileMetadata,
  RawContentUpload,
  StorageBackend,
  StorageFile,
  StorageFileHandle,
} from "@app/lib/file_storage/backend";
export type { StorageAPIError } from "@app/lib/file_storage/types";

import appConfig from "@app/lib/api/config";
import type {
  CopyProtocol,
  FileMetadata,
  RawContentUpload,
  StorageBackend,
  StorageFile,
  StorageFileHandle,
  StorageFileMetadata,
} from "@app/lib/file_storage/backend";
import config from "@app/lib/file_storage/config";
import { isTextBasedStorageContentType } from "@app/lib/file_storage/content_type";
import { S3StorageBackend } from "@app/lib/file_storage/s3";
import {
  isGCSNotFoundError,
  type StorageAPIError,
} from "@app/lib/file_storage/types";
import { setTimeoutAsync, withRetry } from "@app/lib/utils/async_utils";
import logger from "@app/logger/logger";
import type { AllSupportedFileContentType } from "@app/types/files";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { stripNullBytes } from "@app/types/shared/utils/string_utils";
import type { Bucket, File, SaveOptions } from "@google-cloud/storage";
import { RETRYABLE_ERR_FN_DEFAULT, Storage } from "@google-cloud/storage";
import type formidable from "formidable";
import fs from "fs";
import isNumber from "lodash/isNumber";
import type { Readable, Writable } from "stream";
import { pipeline } from "stream/promises";

const GCS_TRANSIENT_RETRY_MAX_ATTEMPTS = 3;
const GCS_TRANSIENT_RETRY_BASE_DELAY_MS = 500;
// Preserves the 500ms, 2000ms backoff curve of the copyFile retry loop
// (delayMs = base * attempt²).
const GCS_TRANSIENT_RETRY_BACKOFF_MULTIPLIER = 4;
const GCS_MAX_RETRIES = 3; // Same as the SDK default.
const GCS_EXTRA_RETRYABLE_ERROR_MESSAGE_REGEX = /socket hang up/i;
// GCS generations are object versions. Matching generation 0 means "create only
// if the object does not already exist", which makes the create safe to retry.
const GCS_OBJECT_DOES_NOT_EXIST_GENERATION_MATCH = 0;

export const DEFAULT_SIGNED_URL_EXPIRATION_DELAY_MS = 5 * 60 * 1000; // 5 minutes.

// Threshold above which file uploads switch from a single multipart POST to a
// resumable upload (see FileResource.getWriteStream). Below it, uploads are
// buffered in memory and written with retry (see parseUploadRequest). Chunk
// size must be a multiple of 256 KiB; GCS recommends at least 8 MiB for
// performance.
export const GCS_RESUMABLE_UPLOAD_THRESHOLD_BYTES = 8 * 1024 * 1024;
export const GCS_RESUMABLE_UPLOAD_CHUNK_SIZE_BYTES = 8 * 1024 * 1024;

interface FileStorageOptions {
  useServiceAccount?: boolean;
}

type RawContentSaveOptions = Pick<
  SaveOptions,
  "preconditionOpts" | "resumable"
>;

function isRetryableGCSError(err: unknown): boolean {
  // ApiError only adds optional fields on top of Error, so a normalized Error
  // is safe to hand to the SDK's default retryable check.
  const error = normalizeError(err);

  return (
    RETRYABLE_ERR_FN_DEFAULT(error) ||
    GCS_EXTRA_RETRYABLE_ERROR_MESSAGE_REGEX.test(error.message)
  );
}

/**
 * Retry an operation that fails with a transient GCS error ("socket hang up"
 * and other errors the SDK considers retryable).
 *
 * Needed for streamed uploads, which bypass the SDK's built-in retryOptions.
 * Only use when the operation can safely be re-run from scratch (e.g. the
 * source stream can be re-created on each attempt).
 */
export async function withRetryOnTransientGCSError<T>(
  operation: () => Promise<T>,
  {
    operationName,
    logContext,
  }: { operationName: string; logContext: Record<string, unknown> }
): Promise<T> {
  const result = await withRetry(operation, {
    maxRetries: GCS_TRANSIENT_RETRY_MAX_ATTEMPTS - 1,
    initialDelayMs: GCS_TRANSIENT_RETRY_BASE_DELAY_MS,
    backoffMultiplier: GCS_TRANSIENT_RETRY_BACKOFF_MULTIPLIER,
    shouldRetry: (err, attempt) => {
      if (!isRetryableGCSError(err)) {
        return false;
      }

      logger.warn(
        {
          err: normalizeError(err),
          ...logContext,
          attempt: attempt + 1,
          maxAttempts: GCS_TRANSIENT_RETRY_MAX_ATTEMPTS,
        },
        `GCS ${operationName} failed, retrying.`
      );

      return true;
    },
  });

  if (result.isErr()) {
    throw result.error;
  }

  return result.value;
}

/**
 * Adapter that exposes a native GCS {@link File} through the provider-neutral
 * {@link StorageFileHandle} interface.
 *
 * Every method delegates to the wrapped `File`. The GCS tuple-returning methods
 * (`download`, `exists`) already match the neutral signatures structurally, so
 * no cast is needed; `getMetadata` projects the GCS `FileMetadata` into a fresh
 * object literal so it satisfies {@link StorageFileMetadata}'s index signature
 * without a cast.
 */
export class GCSFileHandle implements StorageFileHandle {
  readonly name: string;

  constructor(private readonly gcsFile: File) {
    this.name = gcsFile.name;
  }

  delete(opts?: { ignoreNotFound?: boolean }): Promise<unknown> {
    return this.gcsFile.delete(opts);
  }

  save(
    data: Buffer | string,
    opts?: {
      contentType?: string;
      resumable?: boolean;
      preconditionOpts?: { ifGenerationMatch?: number };
    }
  ): Promise<unknown> {
    // Build the GCS SaveOptions explicitly from the neutral fields so no `as`
    // cast bridges the two option shapes.
    const saveOptions: SaveOptions = {
      contentType: opts?.contentType,
      resumable: opts?.resumable,
      preconditionOpts: opts?.preconditionOpts,
    };
    return this.gcsFile.save(data, saveOptions);
  }

  download(): Promise<[Buffer]> {
    return this.gcsFile.download();
  }

  createReadStream(opts?: {
    userProject?: string;
    validation?: boolean;
  }): Readable {
    return this.gcsFile.createReadStream(opts);
  }

  createWriteStream(opts?: {
    contentType?: string;
    resumable?: boolean;
    chunkSize?: number;
    metadata?: { contentType?: string };
  }): Writable {
    return this.gcsFile.createWriteStream(opts);
  }

  exists(): Promise<[boolean]> {
    return this.gcsFile.exists();
  }

  async getMetadata(): Promise<[StorageFileMetadata, unknown]> {
    const [meta, apiResponse] = await this.gcsFile.getMetadata();
    // Spread into a fresh literal so the result satisfies the index signature
    // of StorageFileMetadata without a cast on the GCS FileMetadata.
    return [{ ...meta }, apiResponse];
  }

  copy(destination: StorageFileHandle | string): Promise<unknown> {
    // GCS copy accepts a string | Bucket | File natively. A GCSFileHandle
    // destination narrows to its wrapped File; a string passes straight
    // through; any other StorageFileHandle is reduced to its key name (GCS
    // copies within this backend's own bucket by key). No `as` cast.
    if (destination instanceof GCSFileHandle) {
      return this.gcsFile.copy(destination.gcsFile);
    }
    const destKey =
      typeof destination === "string" ? destination : destination.name;
    return this.gcsFile.copy(destKey);
  }

  // GCS public URLs are always derivable (string template over the bucket),
  // so this never reports the `null` "unconfigured" outcome of the interface.
  publicUrl(): string {
    return this.gcsFile.publicUrl();
  }
}

/**
 * GCS implementation of the provider-neutral {@link StorageBackend} interface.
 *
 * Renamed from `FileStorage`; the historical name is preserved as a deprecated
 * alias at the bottom of this file.
 */
export class GCSStorageBackend implements StorageBackend {
  readonly copyProtocol: CopyProtocol = "gcs";
  private readonly bucket: Bucket;
  private readonly storage: Storage;

  constructor(
    bucketKey: string,
    { useServiceAccount }: FileStorageOptions = { useServiceAccount: true }
  ) {
    // When GCP_USE_ADC=true, ignore SERVICE_ACCOUNT and use Application Default
    // Credentials. In production this resolves to Workload Identity (the GCE/GKE
    // metadata server); in local dev it resolves to the file at
    // GOOGLE_APPLICATION_CREDENTIALS (from `gcloud auth application-default
    // login`). Useful when the GCP org blocks service-account key creation
    // (constraints/iam.disableServiceAccountKeyCreation) — no JSON key is ever
    // created, so the policy never triggers.
    const useAdc = appConfig.getGcpUseAdc();
    this.storage = new Storage({
      keyFilename:
        useServiceAccount && !useAdc ? config.getServiceAccount() : undefined,
      retryOptions: {
        maxRetries: GCS_MAX_RETRIES,
        retryableErrorFn: isRetryableGCSError,
      },
    });

    this.bucket = this.storage.bucket(bucketKey);
  }

  /**
   * Upload functions.
   */

  async uploadFileToBucket(file: formidable.File, destPath: string) {
    // Stream-based uploads via pipeline() + createWriteStream() bypass the
    // SDK's built-in retryOptions, so we need application-level retry.
    // Since the source is a local file we can safely re-create the read stream.
    await withRetryOnTransientGCSError(
      async () => {
        const gcsFile = this.file(destPath);
        const fileStream = fs.createReadStream(file.filepath);

        await pipeline(
          fileStream,
          gcsFile.createWriteStream({
            metadata: {
              contentType: file.mimetype ?? undefined,
            },
          })
        );
      },
      {
        operationName: "file upload (stream)",
        logContext: { destPath },
      }
    );
  }

  async uploadBufferToBucket({
    buffer,
    contentType,
    filePath,
  }: {
    buffer: Buffer;
    contentType: AllSupportedFileContentType;
    filePath: string;
  }) {
    // A single-request upload without preconditions is not retried by the
    // SDK (conditional idempotency), so retry transient errors at the
    // application level: the buffer is replayable.
    await withRetryOnTransientGCSError(
      () => this.file(filePath).save(buffer, { contentType, resumable: false }),
      {
        operationName: "file upload (buffer)",
        logContext: { filePath },
      }
    );
  }

  async uploadRawContentToBucket({
    content,
    contentType,
    filePath,
  }: RawContentUpload) {
    await this.saveRawContentToBucket({ content, contentType, filePath });
  }

  async uploadSmallRawContentToBucketAsNewFile({
    content,
    contentType,
    filePath,
  }: RawContentUpload) {
    await this.saveRawContentToBucket(
      { content, contentType, filePath },
      {
        resumable: false,
        preconditionOpts: {
          ifGenerationMatch: GCS_OBJECT_DOES_NOT_EXIST_GENERATION_MATCH,
        },
      }
    );
  }

  private async saveRawContentToBucket(
    { content, contentType, filePath }: RawContentUpload,
    saveOptions?: RawContentSaveOptions
  ) {
    const gcsFile = this.bucket.file(filePath);

    const contentToSave = Buffer.from(stripNullBytes(content), "utf8");

    await gcsFile.save(contentToSave, {
      contentType,
      ...saveOptions,
    });
  }

  /**
   * Download functions.
   */

  async fetchFileContent(filePath: string) {
    const gcsFile = this.bucket.file(filePath);

    const [content] = await gcsFile.download();
    const [metadata] = await gcsFile.getMetadata();
    const contentType = metadata.contentType;

    if (isTextBasedStorageContentType(contentType)) {
      return stripNullBytes(content.toString());
    }

    return content.toString();
  }

  async fetchFileBuffer(filePath: string): Promise<Uint8Array<ArrayBuffer>> {
    const [buffer] = await this.file(filePath).download();
    return Uint8Array.from(buffer);
  }

  async getFileContentType(
    filename: string
  ): Promise<Result<string | undefined, StorageAPIError>> {
    try {
      const gcsFile = this.file(filename);

      const [metadata] = await gcsFile.getMetadata();

      return new Ok(
        typeof metadata.contentType === "string"
          ? metadata.contentType
          : undefined
      );
    } catch (error) {
      if (isGCSNotFoundError(error)) {
        return new Err(error);
      }

      throw error;
    }
  }

  async getSignedUrl(
    filename: string,
    {
      expirationDelayMs,
      promptSaveAs,
    }: { expirationDelayMs: number; promptSaveAs?: string } = {
      expirationDelayMs: DEFAULT_SIGNED_URL_EXPIRATION_DELAY_MS,
    }
  ): Promise<string> {
    const gcsFile = this.bucket.file(filename);

    const signedUrl = await gcsFile.getSignedUrl({
      version: "v4",
      action: "read",
      expires: new Date().getTime() + expirationDelayMs,
      promptSaveAs,
    });

    return signedUrl.toString();
  }

  file(filename: string): StorageFileHandle {
    return new GCSFileHandle(this.bucket.file(filename));
  }

  /**
   * Returns the native GCS {@link File} for `filename`. Used internally by the
   * GCS→GCS copy path (which needs the raw object) and by call sites that
   * operate on GCS-specific primitives.
   */
  gcsFile(filename: string): File {
    return this.bucket.file(filename);
  }

  async getFiles({
    maxResults,
    prefix,
  }: {
    prefix?: string;
    maxResults: number;
  }): Promise<StorageFile[]> {
    const [files] = await this.bucket.getFiles({ prefix, maxResults });

    return files.map((f) => this.toStorageFile(f));
  }

  /**
   * Lists all objects under `prefix` by following GCS list pagination.
   */
  async getAllFilesByPrefix({
    prefix,
    pageSize = 1000,
  }: {
    prefix: string;
    pageSize?: number;
  }): Promise<{ files: StorageFile[]; pageFetchCount: number }> {
    const allFiles: File[] = [];
    let pageToken: string | undefined;
    let pageFetchCount = 0;

    do {
      const [files, nextQuery] = await this.bucket.getFiles({
        prefix,
        maxResults: pageSize,
        pageToken,
        autoPaginate: false,
      });
      pageFetchCount++;
      allFiles.push(...files);

      const nextToken =
        nextQuery &&
        typeof nextQuery === "object" &&
        "pageToken" in nextQuery &&
        nextQuery.pageToken
          ? String(nextQuery.pageToken)
          : undefined;
      pageToken = nextToken || undefined;
    } while (pageToken);

    return {
      files: allFiles.map((f) => this.toStorageFile(f)),
      pageFetchCount,
    };
  }

  async getSortedFileVersions({
    filePath,
    maxResults,
  }: {
    filePath: string;
    maxResults?: number;
  }): Promise<Result<StorageFile[], Error>> {
    try {
      const [files] = await this.bucket.getFiles({
        prefix: filePath,
        versions: true,
        maxResults,
      });

      // Filter to only the exact file path and sort by generation (newest first)
      // Generation represents the version order in GCS
      // can be string or number per GCS types, though in practice it seems to always be a number
      return new Ok(
        files
          .filter((file) => file.name === filePath)
          .sort((a, b) => {
            const genA = isNumber(a.metadata.generation)
              ? a.metadata.generation
              : Number(a.metadata.generation ?? 0);
            const genB = isNumber(b.metadata.generation)
              ? b.metadata.generation
              : Number(b.metadata.generation ?? 0);
            return genB - genA;
          })
          .map((f) => this.toStorageFile(f))
      );
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /**
   * Projects a native GCS {@link File} (with its loosely-typed `metadata`)
   * into the provider-neutral {@link StorageFile} shape. `generation`/`updated`
   * are coerced to strings to match the listing callers' expectations; `size`
   * falls back to `Number(...)` when GCS returns it as a string.
   */
  private toStorageFile(f: File): StorageFile {
    const meta = f.metadata ?? {};
    return {
      name: f.name,
      generation: meta.generation != null ? String(meta.generation) : undefined,
      updated: meta.updated != null ? String(meta.updated) : undefined,
      contentType:
        typeof meta.contentType === "string" ? meta.contentType : undefined,
      size:
        typeof meta.size === "number"
          ? meta.size
          : meta.size != null
            ? Number(meta.size)
            : undefined,
    };
  }

  get name() {
    return this.bucket.name;
  }

  /**
   * Delete functions.
   */

  async delete(
    filePath: string,
    { ignoreNotFound }: { ignoreNotFound?: boolean } = {}
  ): Promise<void> {
    try {
      await this.file(filePath).delete();
    } catch (err) {
      if (ignoreNotFound && isGCSNotFoundError(err)) {
        return;
      }

      throw err;
    }
  }

  /**
   * Delete exactly one generation of an object. Binds a GCS {@link File} to the
   * specific `generation` before deleting, so other generations (including the
   * live/current one) are untouched. This is the safe primitive for revert-then-
   * prune flows: a path-only {@link delete} there would remove the just-restored
   * current version too.
   */
  async deleteVersion(
    filePath: string,
    generation: string,
    { ignoreNotFound }: { ignoreNotFound?: boolean } = {}
  ): Promise<void> {
    try {
      await this.bucket.file(filePath, { generation }).delete();
    } catch (err) {
      if (ignoreNotFound && isGCSNotFoundError(err)) {
        return;
      }

      throw err;
    }
  }

  /**
   * Copy a file, choosing native GCS server-side copy when the destination
   * speaks the same {@link CopyProtocol} and a portable fetch+save fallback
   * otherwise (e.g. copying to an S3 destination during the AWS migration).
   *
   * The protocol check replaces an `instanceof GCSStorageBackend` test so this
   * code does not depend on the destination's concrete class — it only reads
   * `destinationStorage.copyProtocol` and `destinationStorage.name`. A native
   * copy is performed through this backend's own `Storage` client, which can
   * reach any GCS bucket by name (the destination's `name`), so no access to
   * the destination's internals is required.
   *
   * Retry logic applies to the native path: the GCS SDK's built-in autoRetry is
   * effectively disabled for copy operations and "socket hang up" errors aren't
   * in the SDK's retryable error list anyway. Since copy is idempotent (same
   * source, same destination), retrying is safe.
   */
  async copyFile(
    srcPath: string,
    destPath: string,
    destinationStorage: StorageBackend = this,
    { sourceGeneration }: { sourceGeneration?: string } = {}
  ): Promise<void> {
    // Cross-protocol fallback: when the destination is not a GCS backend we
    // cannot use GCS's native server-side copy. Read the source bytes and write
    // them through the destination backend's `save`. `sourceGeneration` is not
    // honored on this path — no current cross-protocol caller relies on it.
    if (destinationStorage.copyProtocol !== this.copyProtocol) {
      const buf = await this.fetchFileBuffer(srcPath);
      await destinationStorage.save(destPath, Buffer.from(buf));
      return;
    }

    // Same protocol (GCS→GCS): native server-side copy. Construct the
    // destination File from its bucket name via this backend's own Storage
    // client, so the copy works across any two GCS buckets reachable with the
    // current credentials without touching the destination's internals.
    const destinationFile = this.storage
      .bucket(destinationStorage.name)
      .file(destPath);
    const sourceFile = sourceGeneration
      ? this.bucket.file(srcPath, { generation: sourceGeneration })
      : this.gcsFile(srcPath);

    for (
      let attempt = 1;
      attempt <= GCS_TRANSIENT_RETRY_MAX_ATTEMPTS;
      attempt++
    ) {
      try {
        await sourceFile.copy(destinationFile);
        return;
      } catch (err) {
        if (attempt === GCS_TRANSIENT_RETRY_MAX_ATTEMPTS) {
          throw err;
        }

        const delayMs = GCS_TRANSIENT_RETRY_BASE_DELAY_MS * attempt ** 2;

        logger.warn(
          {
            error: normalizeError(err),
            srcBucket: this.name,
            srcPath,
            destBucket: destinationStorage.name,
            destPath,
            attempt,
            maxRetries: GCS_TRANSIENT_RETRY_MAX_ATTEMPTS,
            delayMs,
          },
          "GCS copy failed, retrying."
        );

        await setTimeoutAsync(delayMs);
      }
    }
  }

  async deleteByPrefix(prefix: string): Promise<void> {
    await this.bucket.deleteFiles({ prefix });
  }

  // ---- Direct handle-free operations (preferred for new code) ---------------

  async exists(filePath: string): Promise<boolean> {
    const [exists] = await this.file(filePath).exists();
    return exists;
  }

  async stat(filePath: string): Promise<FileMetadata> {
    const [metadata] = await this.file(filePath).getMetadata();
    return {
      contentType:
        typeof metadata.contentType === "string"
          ? metadata.contentType
          : undefined,
      size:
        typeof metadata.size === "number"
          ? metadata.size
          : metadata.size != null
            ? Number(metadata.size)
            : undefined,
      updated: metadata.updated != null ? String(metadata.updated) : undefined,
    };
  }

  async readStream(filePath: string): Promise<Readable> {
    return this.file(filePath).createReadStream();
  }

  async writeStream(
    filePath: string,
    opts?: {
      contentType?: string;
      resumable?: boolean;
      chunkSize?: number;
    }
  ): Promise<Writable> {
    return this.file(filePath).createWriteStream(opts);
  }

  async save(
    filePath: string,
    data: Buffer,
    opts?: { contentType?: string }
  ): Promise<void> {
    await withRetryOnTransientGCSError(
      () =>
        this.file(filePath).save(data, {
          contentType: opts?.contentType,
          resumable: false,
        }),
      {
        operationName: "file save (direct)",
        logContext: { filePath },
      }
    );
  }
}

/**
 * @deprecated Use {@link StorageBackend} / {@link GCSStorageBackend} instead.
 * Kept so existing imports keep compiling.
 */
export type FileStorage = GCSStorageBackend;
/**
 * @deprecated Use {@link GCSStorageBackend} instead. Kept so existing
 * `new FileStorage(...)` / value-position imports keep compiling.
 */
export const FileStorage = GCSStorageBackend;

const bucketInstances = new Map<string, StorageBackend>();

export const getBucketInstance: (
  bucketConfig: string,
  options?: FileStorageOptions
) => StorageBackend = (bucketConfig, options) => {
  const backend = config.getStorageBackend();
  const cacheKey = `${backend}:${bucketConfig}`;
  // Compute the instance (cached or newly built) into a local so the return
  // type is the non-undefined `StorageBackend` without an `as` cast.
  let instance = bucketInstances.get(cacheKey);
  if (instance === undefined) {
    instance =
      backend === "s3"
        ? new S3StorageBackend(bucketConfig)
        : new GCSStorageBackend(bucketConfig, options);
    bucketInstances.set(cacheKey, instance);
  }
  return instance;
};

export const getPrivateUploadBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getPrivateUploadsBucket(), options);

export const getPublicUploadBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getPublicUploadBucket(), options);

export const getUpsertQueueBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getUpsertQueueBucket(), options);

export const getUdayDataSourcesBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getUdayDataSourcesBucket(), options);

export const getWebhookRequestsBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getWebhookRequestsBucket(), options);

export const getLLMTracesBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getLLMTracesBucket(), options);

export const getPokeUserConfigBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getPokeUserConfigBucket(), options);

export const getTablesBucket = (options?: FileStorageOptions) =>
  getBucketInstance(config.getUdayTablesBucket(), options);
