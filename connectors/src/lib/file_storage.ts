import { connectorsConfig } from "@connectors/connectors/shared/config";
import { apiConfig } from "@connectors/lib/api/config";
import logger from "@connectors/logger/logger";
import { isDevelopment, normalizeError } from "@connectors/types";
import { assertNever } from "@dust-tt/client";
import type { Readable } from "stream";
import { PassThrough, Readable as ReadableFrom, Writable } from "stream";
import { pipeline } from "stream/promises";

/**
 * Connectors-local storage facade (D0, issue #53).
 *
 * connectors is deliberately self-contained (no @app/* imports — same rule as
 * its own api/config module), so this mirrors the front-side Phase A
 * StorageBackend switch at the NARROW surface connectors actually uses:
 * exists / download / save(with optimistic-lock precondition + custom
 * metadata) / generation / listing / streams.
 *
 * STORAGE_BACKEND=gcs (default) keeps today's behavior — the
 * @google-cloud/storage paths run behind this module unchanged. s3 maps the
 * same semantics onto @aws-sdk/client-s3: generation -> ETag,
 * ifGenerationMatch=0 -> create-only (IfNoneMatch "*"), anything else ->
 * If-Match; S3 PreconditionFailed is normalized to a GCS-shaped code=412
 * error so callers keep their existing conflict handling.
 *
 * Zero-GCS-load property (D0 DoD amendment on #53, operator-approved
 * 2026-08-19): NO module-level runtime GCP import exists here — both SDKs are
 * lazy-loaded inside their backend's arm, so a deployment running
 * STORAGE_BACKEND=s3 never loads @google-cloud/storage (and vice versa).
 * Proven by file_storage.test.ts's zero-GCS-load test.
 */

// Narrow file-handle surface the D0 call sites need.
export interface StorageFileHandle {
  exists(): Promise<boolean>;
  download(): Promise<Buffer>;
  getMetadata(): Promise<{
    generation: string | null;
    // Custom metadata map (GCS file.metadata / S3 object Metadata).
    metadata?: Record<string, string>;
  }>;
  save(
    content: string | Buffer,
    options: {
      contentType: string;
      // Custom metadata map — persisted by BOTH backends (GCS nested
      // metadata / S3 object Metadata) and read back via getMetadata(). The
      // github index files and notion accessibility files VALIDATE markers
      // on read-back, so dropping it here is a correctness bug, not cosmetic.
      metadata?: Record<string, string>;
      // null-ish/0 = create-only (object must NOT exist); otherwise the exact
      // generation/ETag the writer observed.
      ifGenerationMatch?: number | string;
    }
  ): Promise<void>;
  // Replace the object's CUSTOM metadata map (github markers; validated on
  // read back). S3 has no in-place update - it copies over itself with
  // MetadataDirective=REPLACE.
  setMetadata(metadata: Record<string, string>): Promise<void>;
  createReadStream(): Readable;
  createWriteStream(options: {
    contentType: string;
    // Custom metadata map (GCS nested metadata / S3 object Metadata).
    metadata?: Record<string, string>;
  }): Writable;
  delete(): Promise<void>;
}

export interface ConnectorsStorage {
  file(bucketName: string, path: string): StorageFileHandle;
  // Paginated prefix listing (github code repository). Callers consume only
  // .name today; the shape stays deliberately minimal.
  listFiles(
    bucketName: string,
    options: {
      prefix: string;
      maxResults?: number;
      pageToken?: string;
    }
  ): Promise<{ files: { name: string }[]; nextPageToken?: string }>;
}

// ---------------------------------------------------------------------------
// Shared type guards ([GEN4]: no unchecked `as` on SDK responses/errors).
// Mirrors the front Phase A guards (lib/file_storage/s3.ts), proven by the
// live S3 contract suite.
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    isRecord(value) && Object.values(value).every((v) => typeof v === "string")
  );
}

// Narrows to the "{ $metadata: { httpStatusCode: number } }" shape carried by
// AWS SDK v3 errors — a dedicated guard keeps the access sound.
function awsErrorHttpStatus(err: unknown): number | undefined {
  if (isRecord(err) && isRecord(err.$metadata)) {
    const status = err.$metadata.httpStatusCode;
    if (typeof status === "number") {
      return status;
    }
  }
  return undefined;
}

function awsErrorName(err: unknown): string | undefined {
  return isRecord(err) && typeof err.name === "string" ? err.name : undefined;
}

// The Node-runtime GetObject body: a Readable carrying the SdkStreamMixin
// (`transformToByteArray`). `instanceof Readable` + the mixin `in`-check
// narrow soundly without a cast (front Phase A pattern).
type SdkReadableBody = ReadableFrom & {
  transformToByteArray: () => Promise<Uint8Array>;
};

function isSdkReadableBody(body: unknown): body is SdkReadableBody {
  return body instanceof ReadableFrom && "transformToByteArray" in body;
}

// Normalized precondition-conflict error: GCS uses code=412, the S3 SDK uses
// name=PreconditionFailed (http 412). One shape, both backends.
export class StoragePreconditionFailedError extends Error {
  readonly code = 412;
}

// ---------------------------------------------------------------------------
// GCS implementation — the original code paths, moved behind the facade.
// The SDK is lazy-loaded on first use: no module-level runtime GCP import
// (D0 DoD amendment on #53), so an s3 deployment never loads it.
// ---------------------------------------------------------------------------

type GcsClient = import("@google-cloud/storage").Storage;

class GcsStorage implements ConnectorsStorage {
  private clientPromise: Promise<GcsClient> | null = null;

  private client(): Promise<GcsClient> {
    if (!this.clientPromise) {
      this.clientPromise = import("@google-cloud/storage").then(
        ({ Storage }) =>
          new Storage({
            // Use local firebase emulator in development mode. The port
            // matches what we have in firebase.json.
            apiEndpoint: isDevelopment() ? "http://localhost:9199" : undefined,
            keyFilename: isDevelopment()
              ? connectorsConfig.getServiceAccount()
              : undefined,
          })
      );
    }
    return this.clientPromise;
  }

  file(bucketName: string, path: string): StorageFileHandle {
    const getFile = async () =>
      (await this.client()).bucket(bucketName).file(path);

    return {
      exists: async () => {
        const [exists] = await (await getFile()).exists();
        return exists;
      },
      download: async () => {
        const [contents] = await (await getFile()).download();
        return contents;
      },
      getMetadata: async () => {
        const [metadata] = await (await getFile()).getMetadata();
        return {
          generation: metadata.generation?.toString() ?? null,
          metadata: isStringRecord(metadata.metadata)
            ? metadata.metadata
            : undefined,
        };
      },
      save: async (content, options) => {
        await (await getFile()).save(content, {
          metadata: {
            contentType: options.contentType,
            ...(options.metadata ? { metadata: options.metadata } : {}),
          },
          ...(options.ifGenerationMatch !== undefined
            ? {
                preconditionOpts: {
                  ifGenerationMatch: options.ifGenerationMatch,
                },
              }
            : {}),
        });
      },
      setMetadata: async (metadata) => {
        await (await getFile()).setMetadata({ metadata });
      },
      createReadStream: () => {
        // Lazy bridge: the SDK loads asynchronously, but the interface is
        // synchronous — return a Readable that pipes the GCS body once the
        // client resolves. Errors destroy the stream (normalizeError).
        const out = new PassThrough();
        void getFile().then(
          (file) => {
            void pipeline(file.createReadStream(), out).catch(() => {
              // pipeline already destroyed `out` with the error — the
              // rejection is expected and already delivered to the consumer.
            });
          },
          (error) => out.destroy(normalizeError(error))
        );
        return out;
      },
      createWriteStream: (options) => {
        // Same lazy bridge in the write direction. The caller-facing
        // Writable completes only after the GCS upload does (final() awaits
        // the pipeline), preserving the raw GCS stream's lifecycle semantics
        // from behind the lazy facade.
        const body = new PassThrough();
        // Error sink: destroy(error) below re-emits the caller's error on
        // `body`; the error is already propagated through the Writable's
        // destroy callback, so without a listener it would escape to the
        // process as an uncaught exception.
        body.on("error", () => undefined);
        const completion = getFile().then((file) =>
          pipeline(
            body,
            file.createWriteStream({
              metadata: {
                contentType: options.contentType,
                metadata: options.metadata,
              },
            })
          )
        );
        return new Writable({
          write(chunk, encoding, callback) {
            if (body.write(chunk, encoding)) {
              callback();
            } else {
              body.once("drain", () => callback());
            }
          },
          final(callback) {
            body.end();
            void completion.then(
              () => callback(),
              (error) => callback(normalizeError(error))
            );
          },
          destroy(error, callback) {
            body.destroy(error ?? undefined);
            void completion.then(
              () => callback(error),
              () => callback(error)
            );
          },
        });
      },
      delete: async () => {
        await (await getFile()).delete();
      },
    };
  }

  async listFiles(
    bucketName: string,
    options: { prefix: string; maxResults?: number; pageToken?: string }
  ): Promise<{ files: { name: string }[]; nextPageToken?: string }> {
    const [files, details] = await (await this.client())
      .bucket(bucketName)
      .getFiles({
        prefix: options.prefix,
        maxResults: options.maxResults,
        pageToken: options.pageToken,
        autoPaginate: false,
      });
    return {
      files: files.map((f) => ({ name: f.name })),
      nextPageToken: details?.pageToken,
    };
  }
}

// ---------------------------------------------------------------------------
// S3 implementation.
// ---------------------------------------------------------------------------

// Injectable for tests: the S3 arm builds its client through this seam so
// tests can supply the in-memory fake without AWS. The real S3Client is
// structurally assignable to this shape (send declared as a METHOD gets the
// standard bivariant method-parameter check) — no cast needed either way;
// responses are narrowed with the guards above.
type S3ClientLike = { send(command: unknown): Promise<unknown> };

let s3ClientFactory: () => S3ClientLike | null = () => null;

export function setS3ClientFactoryForTests(
  factory: () => S3ClientLike | null
): void {
  s3ClientFactory = factory;
}

// The managed-multipart upload behind createWriteStream, as a minimal seam so
// tests can drive the writable's lifecycle (done/abort timing) without AWS.
// Production builds @aws-sdk/lib-storage's Upload over a real S3Client.
export interface S3UploadLike {
  done(): Promise<unknown>;
  abort(): Promise<void>;
}

type S3UploadBuilder = (params: {
  bucketName: string;
  key: string;
  body: PassThrough;
  contentType: string;
  metadata?: Record<string, string>;
}) => Promise<S3UploadLike>;

let s3UploadBuilder: S3UploadBuilder | null = null;

export function setS3UploadBuilderForTests(
  builder: S3UploadBuilder | null
): void {
  s3UploadBuilder = builder;
}

// Lazy S3 client: only constructed when STORAGE_BACKEND=s3 is actually used —
// a gcs deployment never loads the AWS SDK.
async function getS3Client(): Promise<S3ClientLike> {
  const injected = s3ClientFactory();
  if (injected) {
    return injected;
  }
  const { S3Client } = await import("@aws-sdk/client-s3");
  return new S3Client({
    // Explicit region — mandatory on Fargate (no AWS_REGION injection, no
    // IMDS there). Read through apiConfig ([GEN11]).
    region: apiConfig.getAwsRegion(),
  });
}

// Default upload builder: @aws-sdk/lib-storage's managed multipart Upload
// (front Phase A precedent, proven by the live S3 contract suite) — bounded
// memory (queueSize * partSize) and multipart for large streams. Builds its
// own real S3Client via dynamic import (the injected test seam lives at the
// upload-builder level, not the client level).
function makeLibStorageUploadBuilder(
  bucketName: string,
  key: string
): S3UploadBuilder {
  return async ({ body, contentType, metadata }) => {
    const [{ Upload }, { S3Client }] = await Promise.all([
      import("@aws-sdk/lib-storage"),
      import("@aws-sdk/client-s3"),
    ]);
    const client = new S3Client({ region: apiConfig.getAwsRegion() });
    const upload = new Upload({
      client,
      params: {
        Bucket: bucketName,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: metadata,
      },
      leavePartsOnError: false,
    });
    return {
      done: () => upload.done(),
      abort: () => upload.abort(),
    };
  };
}

class S3Storage implements ConnectorsStorage {
  file(bucketName: string, path: string): StorageFileHandle {
    // Commands are imported dynamically per call so the gcs path never loads
    // the AWS SDK (bundle-size + cold-start parity with today).
    const headObject = async () => {
      const { HeadObjectCommand } = await import("@aws-sdk/client-s3");
      const client = await getS3Client();
      return client.send(
        new HeadObjectCommand({ Bucket: bucketName, Key: path })
      );
    };

    return {
      exists: async () => {
        try {
          await headObject();
          return true;
        } catch (error) {
          if (awsErrorHttpStatus(error) === 404) {
            return false;
          }
          throw error;
        }
      },
      download: async () => {
        const { GetObjectCommand } = await import("@aws-sdk/client-s3");
        const client = await getS3Client();
        const response = await client.send(
          new GetObjectCommand({ Bucket: bucketName, Key: path })
        );
        const body = isRecord(response) ? response.Body : undefined;
        if (!isSdkReadableBody(body)) {
          throw new Error(
            `S3 object ${bucketName}/${path} has no readable body`
          );
        }
        return Buffer.from(await body.transformToByteArray());
      },
      getMetadata: async () => {
        const head = await headObject();
        // S3 ETags come quoted; the facade's generation is the unquoted value
        // and save() re-quotes for If-Match.
        const etag =
          isRecord(head) && typeof head.ETag === "string"
            ? head.ETag
            : undefined;
        return {
          generation: etag?.replace(/^"|"$/g, "") ?? null,
          metadata:
            isRecord(head) && isStringRecord(head.Metadata)
              ? head.Metadata
              : undefined,
        };
      },
      save: async (content, options) => {
        const { PutObjectCommand } = await import("@aws-sdk/client-s3");
        const client = await getS3Client();
        try {
          await client.send(
            new PutObjectCommand({
              Bucket: bucketName,
              Key: path,
              Body: content,
              ContentType: options.contentType,
              Metadata: options.metadata,
              ...(options.ifGenerationMatch === 0 ||
              options.ifGenerationMatch === "0"
                ? { IfNoneMatch: "*" } // create-only
                : options.ifGenerationMatch !== undefined
                  ? { IfMatch: `"${options.ifGenerationMatch}"` }
                  : {}),
            })
          );
        } catch (error) {
          if (awsErrorName(error) === "PreconditionFailed") {
            // Normalize to the GCS code=412 shape the callers already handle.
            throw new StoragePreconditionFailedError("S3 precondition failed");
          }
          throw error;
        }
      },
      setMetadata: async (metadata) => {
        // S3: copy-in-place with REPLACE (no in-place metadata update).
        const { CopyObjectCommand } = await import("@aws-sdk/client-s3");
        const client = await getS3Client();
        await client.send(
          new CopyObjectCommand({
            Bucket: bucketName,
            Key: path,
            CopySource: `${bucketName}/${path}`,
            Metadata: metadata,
            MetadataDirective: "REPLACE",
          })
        );
      },
      createReadStream: () => {
        // Lazy-async bridge: start the GET and expose the body as a Readable.
        const out = new PassThrough();
        void (async () => {
          try {
            const { GetObjectCommand } = await import("@aws-sdk/client-s3");
            const client = await getS3Client();
            const response = await client.send(
              new GetObjectCommand({ Bucket: bucketName, Key: path })
            );
            const body = isRecord(response) ? response.Body : undefined;
            if (!isSdkReadableBody(body)) {
              throw new Error(
                `S3 object ${bucketName}/${path} has no readable body`
              );
            }
            await pipeline(body, out);
          } catch (error) {
            out.destroy(normalizeError(error));
          }
        })();
        return out;
      },
      createWriteStream: (options) => {
        // Managed multipart upload with an HONEST lifecycle (review P1):
        // the returned Writable reports "finish" only after S3 confirms
        // (final() awaits the upload), and destroy() aborts the in-flight
        // upload so partial parts are cleaned up. Mirrors front Phase A
        // S3FileHandle.createWriteStream.
        const body = new PassThrough();
        // Error sink: destroy(error) below re-emits the caller's error on
        // `body`; the error is already propagated through the Writable's
        // destroy callback, so without a listener it would escape to the
        // process as an uncaught exception.
        body.on("error", () => undefined);
        const builder =
          s3UploadBuilder ?? makeLibStorageUploadBuilder(bucketName, path);
        const uploadPromise = builder({
          bucketName,
          key: path,
          body,
          contentType: options.contentType,
          metadata: options.metadata,
        });
        const completion = uploadPromise.then((upload) => upload.done());
        return new Writable({
          write(chunk, encoding, callback) {
            // Forward with backpressure: if the PassThrough's buffer is
            // full, wait for 'drain' before accepting more.
            if (body.write(chunk, encoding)) {
              callback();
            } else {
              body.once("drain", () => callback());
            }
          },
          final(callback) {
            // Close the input, then wait for S3 to confirm the upload —
            // callers only see 'finish' after the object is stored.
            body.end();
            void completion.then(
              () => callback(),
              (error) => callback(normalizeError(error))
            );
          },
          destroy(error, callback) {
            // Tear down the body and abort the in-flight upload (or, if the
            // builder has not resolved yet, wait for its inevitable
            // rejection once the destroyed body reaches it).
            body.destroy(error ?? undefined);
            void uploadPromise.then(
              (upload) =>
                upload
                  .abort()
                  .then(
                    () => undefined,
                    () => undefined
                  )
                  .then(() => callback(error)),
              () => callback(error)
            );
          },
        });
      },
      delete: async () => {
        const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
        const client = await getS3Client();
        await client.send(
          new DeleteObjectCommand({ Bucket: bucketName, Key: path })
        );
      },
    };
  }

  async listFiles(
    bucketName: string,
    options: { prefix: string; maxResults?: number; pageToken?: string }
  ): Promise<{ files: { name: string }[]; nextPageToken?: string }> {
    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: options.prefix,
        MaxKeys: options.maxResults,
        ContinuationToken: options.pageToken,
      })
    );
    const contents =
      isRecord(response) && Array.isArray(response.Contents)
        ? response.Contents
        : [];
    const nextToken =
      isRecord(response) &&
      typeof response.NextContinuationToken === "string" &&
      response.IsTruncated === true
        ? response.NextContinuationToken
        : undefined;
    return {
      files: contents.flatMap((o) =>
        isRecord(o) && typeof o.Key === "string" ? [{ name: o.Key }] : []
      ),
      nextPageToken: nextToken,
    };
  }
}

let cached: ConnectorsStorage | null = null;

export function getConnectorsStorage(): ConnectorsStorage {
  if (!cached) {
    const backend = apiConfig.getStorageBackend();
    // [GEN6]: exhaustive switch — adding a backend is a compile error here
    // until handled, never a silent fallthrough to the wrong provider.
    switch (backend) {
      case "gcs":
        cached = new GcsStorage();
        break;
      case "s3":
        cached = new S3Storage();
        break;
      default:
        return assertNever(backend);
    }
    logger.info({ backend }, "Connectors storage backend selected");
  }
  return cached;
}
