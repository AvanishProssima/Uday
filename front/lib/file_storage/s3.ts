/**
 * S3-backed implementation of {@link StorageBackend}.
 *
 * Production smoke test deferred — no S3 bucket is available in this phase.
 * Manual smoke command (operator-run, with a real bucket + AWS creds):
 *
 *   STORAGE_BACKEND=s3 \
 *   UDAY_TEST_STORAGE_BACKEND=s3 UDAY_TEST_STORAGE_BUCKET=<test-bucket> \
 *   AWS_REGION=<region> AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
 *   npx vitest --run lib/file_storage/backend.test.ts
 *
 * TODO(smoke): run the contract suite in backend.test.ts against a real bucket
 * before flipping STORAGE_BACKEND=s3 in any environment.
 *
 * Credential model: the default AWS SDK chain (task role on ECS, instance /
 * workload identity, or `AWS_*` env locally). No keys in code — do NOT add a
 * static-credential provider: the default chain auto-picks up the ECS task
 * role via `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` on Fargate, so it is
 * already prod-correct. The bucket is expected to be versioned for
 * {@link getSortedFileVersions} parity.
 */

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
import {
  isStorageNotFound,
  type StorageAPIError,
} from "@app/lib/file_storage/types";
import { concurrentExecutor, withRetry } from "@app/lib/utils/async_utils";
import logger from "@app/logger/logger";
import type { AllSupportedFileContentType } from "@app/types/files";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { stripNullBytes } from "@app/types/shared/utils/string_utils";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl as getSignedUrlAws } from "@aws-sdk/s3-request-presigner";
import type formidable from "formidable";
import fs from "fs";
import type { Readable } from "stream";
import { PassThrough, Readable as ReadableFrom, Writable } from "stream";

// Mirrors GCS_STORAGE: retry transient S3 5xx and throttling errors.
const S3_TRANSIENT_RETRY_MAX_ATTEMPTS = 3;
const S3_TRANSIENT_RETRY_BASE_DELAY_MS = 500;

const DEFAULT_SIGNED_URL_EXPIRATION_DELAY_SECONDS = 5 * 60; // 5 minutes.

// S3 multipart upload constraints. The minimum allowed part size is 5 MiB; the
// managed uploader enforces this floor regardless of the requested partSize.
const S3_MULTIPART_MIN_PART_SIZE_BYTES = 5 * 1024 * 1024;
const S3_MULTIPART_DEFAULT_PART_SIZE_BYTES = 8 * 1024 * 1024;
// Number of parts uploaded concurrently. Bounded with partSize, this caps the
// uploader's in-memory buffer at queueSize * partSize.
const S3_MULTIPART_QUEUE_SIZE = 4;

// HeadObject fan-out concurrency for list enrichment. ListObjectsV2 — unlike
// the GCS list API — does not return object ContentType, so the list methods
// below head each listed key to restore the StorageFile.contentType contract
// the GCS backend satisfies natively. Consumers surface this to agents
// (files__list); the octet-stream default for listed images is what defeated
// the vision gate in #531 even though the objects themselves carry the right
// ContentType.
const S3_LIST_HEAD_CONCURRENCY = 10;

// S3 SDK error names that are worth retrying (throttling / transient 5xx).
// The S3 SDK throws typed exceptions (S3ServiceException subclasses) whose
// `name` is one of these literals; `normalizeError` preserves `name` on the
// returned Error so a plain string comparison is type-safe.
const RETRYABLE_S3_ERROR_NAMES = new Set([
  "SlowDown",
  "TooManyRequests",
  "ServiceUnavailable",
  "InternalError",
]);

function isTransientS3Error(err: unknown): boolean {
  const e = normalizeError(err);
  return RETRYABLE_S3_ERROR_NAMES.has(e.name);
}

async function withRetryOnTransientS3Error<T>(
  operation: () => Promise<T>,
  {
    operationName,
    logContext,
  }: { operationName: string; logContext: Record<string, unknown> }
): Promise<T> {
  const result = await withRetry(operation, {
    maxRetries: S3_TRANSIENT_RETRY_MAX_ATTEMPTS - 1,
    initialDelayMs: S3_TRANSIENT_RETRY_BASE_DELAY_MS,
    backoffMultiplier: 4,
    shouldRetry: (err, attempt) => {
      if (!isTransientS3Error(err)) {
        return false;
      }
      logger.warn(
        {
          err: normalizeError(err),
          ...logContext,
          attempt: attempt + 1,
          maxAttempts: S3_TRANSIENT_RETRY_MAX_ATTEMPTS,
        },
        `S3 ${operationName} failed, retrying.`
      );
      return true;
    },
  });

  if (result.isErr()) {
    throw result.error;
  }
  return result.value;
}

// The static GetObjectOutput.Body type is the SDK's cross-runtime union
// (`Readable | ReadableStream | Blob`); on the Node runtime the SDK always
// hands back a Readable that also carries the SdkStreamMixin
// (`transformToByteArray`). `instanceof Readable` narrows to the Node branch
// soundly, and the `in` check surfaces the mixin without an `as` cast. Used by
// both download() and fetchBufferAndMeta().
type SdkReadableBody = Readable & {
  transformToByteArray: () => Promise<Uint8Array>;
};

function isSdkReadableBody(body: unknown): body is SdkReadableBody {
  // A Node Readable is the only StreamingBlob the SDK ever returns on this
  // runtime; the `transformToByteArray` mixin presence confirms it.
  return body instanceof ReadableFrom && "transformToByteArray" in body;
}

// Narrows to the shape "{ $metadata: { httpStatusCode: number } }" carried by
// AWS SDK v3 errors. A dedicated type guard keeps the access sound without any
// `as` cast.
function awsErrorHttpStatus(err: unknown): number | undefined {
  if (
    err !== null &&
    typeof err === "object" &&
    "$metadata" in err &&
    err.$metadata !== null &&
    typeof err.$metadata === "object" &&
    "httpStatusCode" in err.$metadata
  ) {
    const status = err.$metadata.httpStatusCode;
    if (typeof status === "number") {
      return status;
    }
  }
  return undefined;
}

/** Wraps an AWS SDK error into a {@link StorageAPIError} for normalization. */
function toStorageError(err: unknown): StorageAPIError {
  // NoSuchKey / NotFound already match isStorageNotFound by name; for other
  // errors the AWS SDK carries `$metadata.httpStatusCode`.
  return { code: awsErrorHttpStatus(err) };
}

/**
 * S3-backed {@link StorageFileHandle}. Implements the same surface as the
 * native GCS File so callers are transparent to the backend.
 *
 * Note on `copy`: S3's CopyObject copies within the same bucket; cross-bucket
 * copies go through {@link S3StorageBackend.copyFile} which can target a
 * different `destinationStorage`.
 */
class S3FileHandle implements StorageFileHandle {
  readonly name: string;

  constructor(
    name: string,
    private readonly client: S3Client,
    private readonly bucket: string
  ) {
    this.name = name;
  }

  async delete(opts?: { ignoreNotFound?: boolean }): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: this.name })
      );
    } catch (err) {
      if (opts?.ignoreNotFound && isStorageNotFound(err)) {
        return;
      }
      throw err;
    }
  }

  async save(
    data: Buffer | string,
    opts?: {
      contentType?: string;
      resumable?: boolean;
      preconditionOpts?: { ifGenerationMatch?: number };
    }
  ): Promise<void> {
    // ifGenerationMatch=0 means "create only"; S3 analog is IfNoneMatch: '*'
    // (rejects if any current version of the key exists).
    const ifNoneMatch =
      opts?.preconditionOpts?.ifGenerationMatch === 0 ? "*" : undefined;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.name,
        Body: typeof data === "string" ? Buffer.from(data) : data,
        ContentType: opts?.contentType,
        IfNoneMatch: ifNoneMatch,
      })
    );
  }

  async download(): Promise<[Buffer]> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: this.name })
    );
    if (!res.Body) {
      const empty: [Buffer] = [Buffer.alloc(0)];
      return empty;
    }
    if (!isSdkReadableBody(res.Body)) {
      // The Node runtime always returns a SdkReadableBody; any other shape is
      // an unexpected runtime misconfiguration, surfaced as a thrown error.
      throw new Error(
        "S3 GetObject returned a non-Readable body (unexpected on Node runtime)"
      );
    }
    const bytes = await res.Body.transformToByteArray();
    const result: [Buffer] = [Buffer.from(bytes)];
    return result;
  }

  createReadStream(_opts?: {
    userProject?: string;
    validation?: boolean;
  }): Readable {
    // The AWS SDK GetObject body is itself a Readable; fetch and pipe lazily.
    // Returned as a Readable so callers can consume it exactly like the GCS
    // createReadStream result.
    return ReadableFrom.from(
      (async function* (self: S3FileHandle) {
        const res = await self.client.send(
          new GetObjectCommand({ Bucket: self.bucket, Key: self.name })
        );
        if (!res.Body) {
          return;
        }
        if (!isSdkReadableBody(res.Body)) {
          throw new Error(
            "S3 GetObject returned a non-Readable body (unexpected on Node runtime)"
          );
        }
        // transformToByteArray consumes the stream once; yield it back out so
        // downstream consumers see a normal byte Readable.
        const bytes = await res.Body.transformToByteArray();
        yield Buffer.from(bytes);
      })(this)
    );
  }

  createWriteStream(opts?: {
    contentType?: string;
    resumable?: boolean;
    chunkSize?: number;
    metadata?: { contentType?: string };
  }): Writable {
    const contentType = opts?.metadata?.contentType ?? opts?.contentType;
    // Stream into the AWS managed multipart uploader instead of buffering the
    // whole file and PutObject-ing on finish. Two correctness properties this
    // gives over the old buffered approach:
    //   1. The Writable only reports "finish" AFTER S3 confirms the upload
    //      (upload.done() resolves), so callers never see "upload complete"
    //      before the object is actually stored.
    //   2. S3 failures surface as stream errors (via the final/destroy
    //      callbacks), so they reach the caller instead of being swallowed.
    // Memory is bounded: the uploader buffers at most
    // queueSize * partSize bytes (not the whole file), and the PassThrough
    // applies backpressure to the writer. The chunkSize opt maps to partSize
    // (floor at S3's 5 MiB minimum); resumable is accepted for interface parity.
    const body = new PassThrough();
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: this.name,
        Body: body,
        ContentType: contentType,
      },
      partSize: Math.max(
        opts?.chunkSize ?? S3_MULTIPART_DEFAULT_PART_SIZE_BYTES,
        S3_MULTIPART_MIN_PART_SIZE_BYTES
      ),
      queueSize: S3_MULTIPART_QUEUE_SIZE,
      leavePartsOnError: false,
    });
    // Start the upload eagerly; it consumes `body` as parts fill up. The
    // promise resolves when the multipart upload completes (or rejects on
    // failure) — `final` awaits it before signaling stream completion.
    const completion = upload.done();

    return new Writable({
      write(chunk, encoding, callback) {
        // Forward to the PassThrough and honor backpressure: if the underlying
        // stream's buffer is full, wait for 'drain' before accepting more.
        if (body.write(chunk, encoding)) {
          callback();
        } else {
          body.once("drain", () => callback());
        }
      },
      final(callback) {
        // Close the input stream, then wait for S3 to confirm the upload.
        // This is the key fix: callers only see 'finish' after upload.done().
        body.end();
        completion.then(
          () => callback(),
          (err) => callback(normalizeError(err))
        );
      },
      destroy(error, callback) {
        // On error/teardown, abort the in-flight upload so partial parts are
        // cleaned up (leavePartsOnError: false), then propagate the error.
        body.destroy(error ?? undefined);
        void upload.abort().finally(() => callback(error));
      },
    });
  }

  async exists(): Promise<[boolean]> {
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: this.name })
      );
      return [true];
    } catch (err) {
      if (isStorageNotFound(err)) {
        return [false];
      }
      throw err;
    }
  }

  async getMetadata(): Promise<[StorageFileMetadata, unknown]> {
    const res = await this.client.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: this.name })
    );
    // Map S3 metadata fields to the loose shape callers index dynamically
    // (contentType, size, updated, generation/versionId). Second tuple
    // element is unused (parity with GCS's [metadata, apiResponse]).
    return [
      {
        contentType: res.ContentType,
        size: res.ContentLength,
        updated: res.LastModified?.toISOString(),
        generation: res.VersionId,
      },
      undefined,
    ];
  }

  async copy(destination: StorageFileHandle | string): Promise<void> {
    const destKey =
      typeof destination === "string" ? destination : destination.name;
    const destBucket =
      typeof destination === "string"
        ? this.bucket
        : destination instanceof S3FileHandle
          ? destination.bucket
          : this.bucket;
    await this.client.send(
      new CopyObjectCommand({
        Bucket: destBucket,
        Key: destKey,
        CopySource: `${this.bucket}/${this.name}`,
      })
    );
  }

  /**
   * Returns a public URL for this object derived from the configured
   * `S3_PUBLIC_BASE_URL` (normally a CloudFront domain, or a custom domain
   * fronting a private bucket via Origin Access Control). Each path segment of
   * the object key is percent-encoded so keys with special characters produce
   * valid URLs, while the `/` separators between segments are preserved.
   *
   * Do NOT derive the URL from `this.client.config.region`: in AWS SDK v3 that
   * is an async provider, not the region string, so it yields a malformed
   * (`https://...s3.[object Function]...`) URL. The configured base URL also
   * works with CloudFront/custom domains and does not assume a direct S3
   * endpoint is publicly reachable.
   *
   * Reserved for genuinely public assets (avatars, public uploads). For
   * private objects use {@link StorageBackend.getSignedUrl} instead. Returns
   * `null` — a typed, non-throwing configuration outcome — when
   * `S3_PUBLIC_BASE_URL` is not configured, so callers branch on the outcome
   * (C7 signed-URL fallback, issue #50) instead of catching an error.
   */
  publicUrl(): string | null {
    const baseUrl = config.getOptionalS3PublicBaseUrl();
    if (!baseUrl) {
      return null;
    }
    const encodedKey = this.name.split("/").map(encodeURIComponent).join("/");
    return `${baseUrl.replace(/\/$/, "")}/${encodedKey}`;
  }
}

export class S3StorageBackend implements StorageBackend {
  readonly copyProtocol: CopyProtocol = "s3";
  private readonly client: S3Client;
  private readonly bucketName: string;

  constructor(bucketKey: string) {
    // Explicit region is required on Fargate: the runtime does not inject
    // `AWS_REGION`, and the IMDS region path needs the EC2 instance profile
    // (unavailable on Fargate). The optional endpoint + forcePathStyle are
    // for LocalStack in local dev only — both stay unset in production so the
    // client talks to real AWS. Credentials are intentionally left to the
    // default chain: it auto-resolves the ECS task role via
    // `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`, so no static-credential
    // provider is needed (see file-header note).
    const endpoint = config.getOptionalS3ClientEndpoint();
    this.client = new S3Client({
      region: config.getAwsRegion(),
      ...(endpoint !== undefined && {
        endpoint,
        forcePathStyle: config.getOptionalS3ForcePathStyle(),
      }),
    });
    this.bucketName = bucketKey;
  }

  get name(): string {
    return this.bucketName;
  }

  file(filename: string): StorageFileHandle {
    return new S3FileHandle(filename, this.client, this.bucketName);
  }

  // ---- Upload ---------------------------------------------------------------

  async uploadFileToBucket(
    file: formidable.File,
    destPath: string
  ): Promise<void> {
    await withRetryOnTransientS3Error(
      async () => {
        const fileStream = fs.createReadStream(file.filepath);
        await this.client.send(
          new PutObjectCommand({
            Bucket: this.bucketName,
            Key: destPath,
            Body: fileStream,
            ContentType: file.mimetype ?? undefined,
          })
        );
      },
      { operationName: "file upload (stream)", logContext: { destPath } }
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
  }): Promise<void> {
    await withRetryOnTransientS3Error(
      () =>
        this.client.send(
          new PutObjectCommand({
            Bucket: this.bucketName,
            Key: filePath,
            Body: buffer,
            ContentType: contentType,
          })
        ),
      { operationName: "file upload (buffer)", logContext: { filePath } }
    );
  }

  async uploadRawContentToBucket({
    content,
    contentType,
    filePath,
  }: RawContentUpload): Promise<void> {
    const buf = Buffer.from(stripNullBytes(content), "utf8");
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: filePath,
        Body: buf,
        ContentType: contentType,
      })
    );
  }

  async uploadSmallRawContentToBucketAsNewFile({
    content,
    contentType,
    filePath,
  }: RawContentUpload): Promise<void> {
    // Create-only: IfNoneMatch:'*' rejects if the object already exists.
    const buf = Buffer.from(stripNullBytes(content), "utf8");
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: filePath,
        Body: buf,
        ContentType: contentType,
        IfNoneMatch: "*",
      })
    );
  }

  // ---- Download -------------------------------------------------------------

  async fetchFileContent(filePath: string): Promise<string> {
    const [buf, meta] = await this.fetchBufferAndMeta(filePath);
    const contentType = meta.contentType;
    if (isTextBasedStorageContentType(contentType)) {
      return stripNullBytes(buf.toString());
    }
    return buf.toString();
  }

  private async fetchBufferAndMeta(
    filePath: string
  ): Promise<[Buffer, FileMetadata]> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucketName, Key: filePath })
    );
    if (!res.Body) {
      return [Buffer.alloc(0), {}];
    }
    if (!isSdkReadableBody(res.Body)) {
      throw new Error(
        "S3 GetObject returned a non-Readable body (unexpected on Node runtime)"
      );
    }
    const bytes = await res.Body.transformToByteArray();
    return [
      Buffer.from(bytes),
      {
        contentType: res.ContentType,
        size: res.ContentLength,
        updated: res.LastModified?.toISOString(),
      },
    ];
  }

  async fetchFileBuffer(filePath: string): Promise<Uint8Array> {
    const [buf] = await this.fetchBufferAndMeta(filePath);
    return Uint8Array.from(buf);
  }

  // ---- Signed URL -----------------------------------------------------------

  async getSignedUrl(
    filename: string,
    opts?: { expirationDelayMs?: number; promptSaveAs?: string }
  ): Promise<string> {
    const expiresInSeconds =
      opts?.expirationDelayMs !== undefined
        ? Math.floor(opts.expirationDelayMs / 1000)
        : DEFAULT_SIGNED_URL_EXPIRATION_DELAY_SECONDS;
    const cmd = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: filename,
      // promptSaveAs maps to Content-Disposition (response-content-type).
      ResponseContentDisposition: opts?.promptSaveAs
        ? `attachment; filename="${opts.promptSaveAs}"`
        : undefined,
    });
    return getSignedUrlAws(this.client, cmd, { expiresIn: expiresInSeconds });
  }

  // ---- Listing --------------------------------------------------------------

  async getFiles({
    prefix,
    maxResults,
  }: {
    prefix?: string;
    maxResults: number;
  }): Promise<StorageFile[]> {
    const res = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucketName,
        Prefix: prefix,
        MaxKeys: maxResults,
      })
    );
    const files = (res.Contents ?? [])
      .filter(
        (o): o is { Key: string; LastModified?: Date; Size?: number } =>
          o.Key !== undefined
      )
      .map((o) => ({
        name: o.Key,
        updated: o.LastModified?.toISOString(),
        size: o.Size,
      }));
    return this.enrichWithContentTypes(files);
  }

  async getAllFilesByPrefix({
    prefix,
    pageSize = 1000,
  }: {
    prefix: string;
    pageSize?: number;
  }): Promise<{ files: StorageFile[]; pageFetchCount: number }> {
    const allFiles: StorageFile[] = [];
    let continuationToken: string | undefined;
    let pageFetchCount = 0;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: prefix,
          MaxKeys: pageSize,
          ContinuationToken: continuationToken,
        })
      );
      pageFetchCount++;
      for (const o of res.Contents ?? []) {
        if (o.Key === undefined) {
          continue;
        }
        allFiles.push({
          name: o.Key,
          updated: o.LastModified?.toISOString(),
          size: o.Size,
        });
      }
      continuationToken = res.IsTruncated
        ? res.NextContinuationToken
        : undefined;
    } while (continuationToken);
    return {
      files: await this.enrichWithContentTypes(allFiles),
      pageFetchCount,
    };
  }

  // ListObjectsV2 omits ContentType (HeadObject carries it): head each listed
  // key — folder placeholders excluded, they are surfaced as directories and
  // never read with a content type — so StorageFile.contentType parity with
  // the GCS backend holds for every list consumer. A failed head (object
  // deleted between list and head, transient error) degrades to the entry
  // keeping contentType undefined rather than failing the listing; callers
  // apply their own octet-stream default for that case.
  private async enrichWithContentTypes(
    files: StorageFile[]
  ): Promise<StorageFile[]> {
    const targets = files.filter(
      (f) => f.contentType === undefined && !f.name.endsWith("/")
    );
    if (targets.length === 0) {
      return files;
    }
    let failures = 0;
    const contentTypes = await concurrentExecutor(
      targets,
      async (f) => {
        try {
          const res = await this.client.send(
            new HeadObjectCommand({ Bucket: this.bucketName, Key: f.name })
          );
          return res.ContentType;
        } catch {
          failures++;
          return undefined;
        }
      },
      { concurrency: S3_LIST_HEAD_CONCURRENCY }
    );
    if (failures > 0) {
      logger.warn(
        { bucket: this.bucketName, failures, listed: targets.length },
        "S3 list ContentType enrichment: some HeadObject calls failed; those entries keep an unset contentType"
      );
    }
    const byName = new Map(
      targets.map((f, i) => [f.name, contentTypes[i]] as const)
    );
    return files.map((f) => {
      if (f.contentType !== undefined || !byName.has(f.name)) {
        return f;
      }
      const contentType = byName.get(f.name);
      return contentType === undefined ? f : { ...f, contentType };
    });
  }

  async getSortedFileVersions({
    filePath,
    maxResults,
  }: {
    filePath: string;
    maxResults?: number;
  }): Promise<Result<StorageFile[], Error>> {
    try {
      const res = await this.client.send(
        new ListObjectVersionsCommand({
          Bucket: this.bucketName,
          Prefix: filePath,
          MaxKeys: maxResults,
        })
      );
      // Filter to the exact key and sort by LastModified (newest first).
      const versions = (res.Versions ?? [])
        .filter(
          (
            v
          ): v is {
            Key: string;
            VersionId?: string;
            LastModified?: Date;
            Size?: number;
          } => v.Key === filePath
        )
        .sort((a, b) => {
          const ta = a.LastModified?.getTime() ?? 0;
          const tb = b.LastModified?.getTime() ?? 0;
          return tb - ta;
        })
        .map((v) => ({
          name: v.Key,
          generation:
            v.VersionId !== undefined ? String(v.VersionId) : undefined,
          updated: v.LastModified?.toISOString(),
          size: v.Size,
        }));
      return new Ok(versions);
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  // ---- Metadata -------------------------------------------------------------

  async getFileContentType(
    filename: string
  ): Promise<Result<string | undefined, StorageAPIError>> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: filename,
        })
      );
      return new Ok(res.ContentType);
    } catch (err) {
      if (isStorageNotFound(err)) {
        return new Err(toStorageError(err));
      }
      throw err;
    }
  }

  // ---- Delete / copy --------------------------------------------------------

  async delete(
    filePath: string,
    opts?: { ignoreNotFound?: boolean }
  ): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucketName,
          Key: filePath,
        })
      );
    } catch (err) {
      if (opts?.ignoreNotFound && isStorageNotFound(err)) {
        return;
      }
      throw err;
    }
  }

  /**
   * Delete exactly one object version by its S3 `VersionId`. Specifying
   * `VersionId` on {@link DeleteObjectCommand} removes that specific version
   * and only it — no delete marker is created and the live/current version
   * survives. This is the safe primitive for revert-then-prune flows: a
   * path-only {@link delete} (no VersionId) on a versioned bucket inserts a
   * delete marker that hides every version, including the just-restored one.
   */
  async deleteVersion(
    filePath: string,
    versionId: string,
    opts?: { ignoreNotFound?: boolean }
  ): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucketName,
          Key: filePath,
          VersionId: versionId,
        })
      );
    } catch (err) {
      if (opts?.ignoreNotFound && isStorageNotFound(err)) {
        return;
      }
      throw err;
    }
  }

  async copyFile(
    srcPath: string,
    destPath: string,
    destinationStorage?: StorageBackend,
    opts?: { sourceGeneration?: string }
  ): Promise<void> {
    const dest = destinationStorage ?? this;
    // Cross-protocol fallback: when the destination is not an S3 backend,
    // read the source bytes and save them through the destination backend.
    // sourceGeneration (an S3 versionId) is honored only on S3→S3.
    if (dest.copyProtocol !== this.copyProtocol) {
      const buf = await this.fetchFileBuffer(srcPath);
      await dest.save(destPath, Buffer.from(buf));
      return;
    }
    // Same protocol (S3→S3): native server-side copy. The CopyObject command
    // is sent through this backend's own client and targets the destination by
    // its bucket name (`dest.name`), so it works across any two S3 buckets the
    // current credentials can write to, without touching the destination's
    // internals or depending on its concrete class.
    const copySource =
      opts?.sourceGeneration !== undefined
        ? `${this.bucketName}/${srcPath}?versionId=${opts.sourceGeneration}`
        : `${this.bucketName}/${srcPath}`;
    await this.client.send(
      new CopyObjectCommand({
        Bucket: dest.name,
        Key: destPath,
        CopySource: copySource,
      })
    );
  }

  async deleteByPrefix(prefix: string): Promise<void> {
    let continuationToken: string | undefined;
    do {
      const list = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: prefix,
          MaxKeys: 1000,
          ContinuationToken: continuationToken,
        })
      );
      const objects = (list.Contents ?? [])
        .filter((o): o is { Key: string } => o.Key !== undefined)
        .map((o) => ({ Key: o.Key }));
      if (objects.length > 0) {
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucketName,
            Delete: { Objects: objects },
          })
        );
      }
      continuationToken = list.IsTruncated
        ? list.NextContinuationToken
        : undefined;
    } while (continuationToken);
  }

  // ---- Direct handle-free operations ----------------------------------------

  async exists(filePath: string): Promise<boolean> {
    return (await this.file(filePath).exists())[0];
  }

  async stat(filePath: string): Promise<FileMetadata> {
    const [meta] = await this.file(filePath).getMetadata();
    return {
      contentType:
        typeof meta.contentType === "string" ? meta.contentType : undefined,
      size:
        typeof meta.size === "number"
          ? meta.size
          : meta.size !== undefined && meta.size !== null
            ? Number(meta.size)
            : undefined,
      updated:
        meta.updated !== undefined && meta.updated !== null
          ? String(meta.updated)
          : undefined,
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
    await withRetryOnTransientS3Error(
      () =>
        this.client.send(
          new PutObjectCommand({
            Bucket: this.bucketName,
            Key: filePath,
            Body: data,
            ContentType: opts?.contentType,
          })
        ),
      { operationName: "file save", logContext: { filePath } }
    );
  }
}
