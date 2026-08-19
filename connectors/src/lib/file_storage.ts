import { connectorsConfig } from "@connectors/connectors/shared/config";
import { apiConfig } from "@connectors/lib/api/config";
import logger from "@connectors/logger/logger";
import { EnvironmentConfig, isDevelopment } from "@connectors/types";
import { Storage } from "@google-cloud/storage";
import { PassThrough, type Readable, type Writable } from "stream";

/**
 * Connectors-local storage facade (D0, issue #53).
 *
 * connectors is deliberately self-contained (no @app/* imports — same rule as
 * its own api/config module), so this mirrors the front-side Phase A
 * StorageBackend switch at the NARROW surface connectors actually uses:
 * exists / download / save(with optimistic-lock precondition) / generation.
 *
 * STORAGE_BACKEND=gcs (default) keeps today's behavior byte-for-byte — the
 * @google-cloud/storage paths move behind this module unchanged. s3 maps the
 * same semantics onto @aws-sdk/client-s3: generation -> ETag,
 * ifGenerationMatch=0 -> create-only (IfNoneMatch "*"), anything else ->
 * If-Match; S3 PreconditionFailed is normalized to a GCS-shaped code=412
 * error so callers keep their existing conflict handling.
 *
 * The @google-cloud/storage import above stays behind the gcs branch and is
 * exercised only when STORAGE_BACKEND=gcs — the D0 DoD targets RUNTIME GCS
 * usage being switchable, per TICKET-D0.
 */

// Narrow file-handle surface the four D0 call sites need.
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
      // null-ish/0 = create-only (object must NOT exist); otherwise the exact
      // generation/ETag the writer observed.
      ifGenerationMatch?: number | string;
    }
  ): Promise<void>;
  // Stream surfaces (microsoft delta sync): GCS passes through; S3 maps onto
  // GetObject's body / a chunked PutObject behind a Writable.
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

// GCS implementation — the original code paths, moved behind the facade.
class GcsStorage implements ConnectorsStorage {
  private storage: Storage;

  constructor() {
    this.storage = new Storage({
      // Use local firebase emulator in development mode. The port matches what
      // we have in firebase.json.
      apiEndpoint: isDevelopment() ? "http://localhost:9199" : undefined,
      keyFilename: isDevelopment()
        ? connectorsConfig.getServiceAccount()
        : undefined,
    });
  }

  file(bucketName: string, path: string): StorageFileHandle {
    const file = this.storage.bucket(bucketName).file(path);

    return {
      exists: async () => {
        const [exists] = await file.exists();
        return exists;
      },
      download: async () => {
        const [contents] = await file.download();
        return contents;
      },
      getMetadata: async () => {
        const [metadata] = await file.getMetadata();
        return {
          generation: metadata.generation?.toString() ?? null,
          metadata:
            (metadata.metadata as Record<string, string> | undefined) ??
            undefined,
        };
      },
      save: async (content, options) => {
        await file.save(content, {
          metadata: { contentType: options.contentType },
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
        await file.setMetadata({ metadata });
      },
      createReadStream: () => file.createReadStream(),
      createWriteStream: (options) =>
        file.createWriteStream({
          metadata: {
            contentType: options.contentType,
            metadata: options.metadata,
          },
        }),
      delete: async () => {
        await file.delete();
      },
    };
  }

  async listFiles(
    bucketName: string,
    options: { prefix: string; maxResults?: number; pageToken?: string }
  ): Promise<{ files: { name: string }[]; nextPageToken?: string }> {
    const [files, details] = await this.storage.bucket(bucketName).getFiles({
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

// Normalized precondition-conflict error: GCS uses code=412, the S3 SDK uses
// name=PreconditionFailed (http 412). One shape, both backends.
export class StoragePreconditionFailedError extends Error {
  readonly code = 412;
}

// Injectable for tests: the S3 branch builds its client through this so unit
// tests can supply a fake without AWS.
type S3ClientLike = {
  send: (command: unknown) => Promise<unknown>;
};

let s3ClientFactory: () => S3ClientLike | null = () => null;

export function setS3ClientFactoryForTests(
  factory: () => S3ClientLike | null
): void {
  s3ClientFactory = factory;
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
    region: EnvironmentConfig.getEnvVariable("AWS_REGION"),
  }) as unknown as S3ClientLike;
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
          if (
            typeof error === "object" &&
            error !== null &&
            "$metadata" in error &&
            (error as { $metadata?: { httpStatusCode?: number } }).$metadata
              ?.httpStatusCode === 404
          ) {
            return false;
          }
          throw error;
        }
      },
      download: async () => {
        const { GetObjectCommand } = await import("@aws-sdk/client-s3");
        const client = await getS3Client();
        const response = (await client.send(
          new GetObjectCommand({ Bucket: bucketName, Key: path })
        )) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
        if (!response.Body) {
          throw new Error(`S3 object ${bucketName}/${path} has no body`);
        }
        return Buffer.from(await response.Body.transformToByteArray());
      },
      getMetadata: async () => {
        const head = (await headObject()) as {
          ETag?: string;
          Metadata?: Record<string, string>;
        };
        // S3 ETags come quoted; the facade's generation is the unquoted value
        // and save() re-quotes for If-Match.
        return {
          generation: head.ETag?.replace(/^"|"$/g, "") ?? null,
          metadata: head.Metadata,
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
              ...(options.ifGenerationMatch === 0 ||
              options.ifGenerationMatch === "0"
                ? { IfNoneMatch: "*" } // create-only
                : options.ifGenerationMatch !== undefined
                  ? { IfMatch: `"${options.ifGenerationMatch}"` }
                  : {}),
            })
          );
        } catch (error) {
          if (
            typeof error === "object" &&
            error !== null &&
            "name" in error &&
            (error as { name?: string }).name === "PreconditionFailed"
          ) {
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
            const response = (await client.send(
              new GetObjectCommand({ Bucket: bucketName, Key: path })
            )) as { Body?: Readable };
            if (!response.Body) {
              throw new Error(`S3 object ${bucketName}/${path} has no body`);
            }
            response.Body.pipe(out);
          } catch (error) {
            out.destroy(error as Error);
          }
        })();
        return out;
      },
      createWriteStream: (options) => {
        const input = new PassThrough();
        void (async () => {
          try {
            const { PutObjectCommand } = await import("@aws-sdk/client-s3");
            const client = await getS3Client();
            await client.send(
              new PutObjectCommand({
                Bucket: bucketName,
                Key: path,
                Body: input,
                ContentType: options.contentType,
                Metadata: options.metadata,
              })
            );
          } catch (error) {
            input.destroy(error as Error);
          }
        })();
        return input;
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
    const response = (await client.send(
      new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: options.prefix,
        MaxKeys: options.maxResults,
        ContinuationToken: options.pageToken,
      })
    )) as {
      Contents?: { Key?: string }[];
      NextContinuationToken?: string;
      IsTruncated?: boolean;
    };
    return {
      files: (response.Contents ?? [])
        .filter((o) => o.Key !== undefined)
        .map((o) => ({ name: o.Key as string })),
      nextPageToken: response.IsTruncated
        ? response.NextContinuationToken
        : undefined,
    };
  }
}

let cached: ConnectorsStorage | null = null;

export function getConnectorsStorage(): ConnectorsStorage {
  if (!cached) {
    const backend = apiConfig.getStorageBackend();
    logger.info({ backend }, "Connectors storage backend selected");
    cached = backend === "s3" ? new S3Storage() : new GcsStorage();
  }
  return cached;
}
