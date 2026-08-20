import { Readable } from "stream";

/**
 * In-memory S3 semantics for the connectors storage facade's test seam
 * (D0, issue #53).
 *
 * Implements the commands the facade issues (HeadObject / GetObject /
 * PutObject / CopyObject / DeleteObject / ListObjectsV2) with REAL S3
 * behavior — ETag generation, If-Match / If-NoneMatch precondition
 * enforcement, custom-metadata storage, pagination — so the per-path tests
 * (webhook router, notion, microsoft, github) drive the real call-site code
 * against actual S3 semantics instead of mocked responses.
 *
 * Dispatch is on the command constructor's name (the facade builds real SDK
 * command objects; no test bundling step minifies them). Command inputs are
 * read through record guards — no casts.
 */

interface StoredObject {
  body: Buffer;
  contentType?: string;
  metadata?: Record<string, string>;
  // Unquoted ETag (the facade quotes/unquotes around If-Match).
  etag: string;
}

// The error shape the facade guards on: AWS SDK v3 errors carry
// `$metadata.httpStatusCode` and a `name` (PreconditionFailed, NotFound).
export class InMemoryS3Error extends Error {
  readonly $metadata: { httpStatusCode: number };

  constructor(name: string, httpStatusCode: number) {
    super(`${name} (in-memory S3, http ${httpStatusCode})`);
    this.name = name;
    this.$metadata = { httpStatusCode };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    isRecord(value) && Object.values(value).every((v) => typeof v === "string")
  );
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
  return isStringRecord(value) ? value : undefined;
}

export class InMemoryS3 {
  private buckets = new Map<string, Map<string, StoredObject>>();
  private etagCounter = 0;

  /** Test-facing object map for direct assertions. */
  objects(bucketName: string): Map<string, StoredObject> {
    const bucket = this.buckets.get(bucketName);
    if (!bucket) {
      throw new Error(`InMemoryS3: unknown bucket ${bucketName}`);
    }
    return bucket;
  }

  private store(bucketName: string): Map<string, StoredObject> {
    let bucket = this.buckets.get(bucketName);
    if (!bucket) {
      bucket = new Map();
      this.buckets.set(bucketName, bucket);
    }
    return bucket;
  }

  async send(command: unknown): Promise<unknown> {
    const name = isRecord(command) ? command.constructor?.name : undefined;
    const input =
      isRecord(command) && isRecord(command.input) ? command.input : {};
    switch (name) {
      case "PutObjectCommand":
        return this.putObject(input);
      case "HeadObjectCommand":
        return this.headObject(input);
      case "GetObjectCommand":
        return this.getObject(input);
      case "CopyObjectCommand":
        return this.copyObject(input);
      case "DeleteObjectCommand":
        return this.deleteObject(input);
      case "ListObjectsV2Command":
        return this.listObjectsV2(input);
      default:
        throw new Error(
          `InMemoryS3: unsupported command ${String(name)} — extend the fake if a facade path needs it`
        );
    }
  }

  private putObject(input: Record<string, unknown>): unknown {
    const bucketName = asString(input.Bucket);
    const key = asString(input.Key);
    if (!bucketName || !key) {
      throw new Error("InMemoryS3: PutObject without Bucket/Key");
    }
    const bucket = this.store(bucketName);
    const existing = bucket.get(key);

    // Real S3 precondition semantics.
    if (input.IfNoneMatch === "*" && existing) {
      throw new InMemoryS3Error("PreconditionFailed", 412);
    }
    const ifMatch = asString(input.IfMatch);
    if (ifMatch !== undefined) {
      if (!existing || `"${existing.etag}"` !== ifMatch) {
        throw new InMemoryS3Error("PreconditionFailed", 412);
      }
    }

    const body = this.toBuffer(input.Body);
    const etag = `etag-${++this.etagCounter}`;
    bucket.set(key, {
      body,
      contentType: asString(input.ContentType),
      metadata: asStringRecord(input.Metadata),
      etag,
    });
    return { ETag: `"${etag}"` };
  }

  private toBuffer(body: unknown): Buffer {
    if (typeof body === "string") {
      return Buffer.from(body);
    }
    if (Buffer.isBuffer(body)) {
      return body;
    }
    if (body instanceof Uint8Array) {
      return Buffer.from(body);
    }
    throw new Error(
      "InMemoryS3: PutObject Body must be a string/Buffer (streaming uploads go through the upload-builder seam)"
    );
  }

  private requireObject(input: Record<string, unknown>): {
    bucketName: string;
    key: string;
    object: StoredObject;
  } {
    const bucketName = asString(input.Bucket);
    const key = asString(input.Key);
    if (!bucketName || !key) {
      throw new Error("InMemoryS3: command without Bucket/Key");
    }
    const bucket = this.buckets.get(bucketName);
    const object = bucket?.get(key);
    if (!bucket || !object) {
      throw new InMemoryS3Error("NotFound", 404);
    }
    return { bucketName, key, object };
  }

  private headObject(input: Record<string, unknown>): unknown {
    const { object } = this.requireObject(input);
    return {
      ETag: `"${object.etag}"`,
      ContentType: object.contentType,
      Metadata: object.metadata,
    };
  }

  private getObject(input: Record<string, unknown>): unknown {
    const { object } = this.requireObject(input);
    // A Node Readable carrying the SdkStreamMixin, like the real SDK on Node.
    const body = Object.assign(Readable.from([object.body]), {
      transformToByteArray: async () =>
        new Uint8Array(
          object.body.buffer,
          object.body.byteOffset,
          object.body.byteLength
        ),
    });
    return {
      Body: body,
      ContentType: object.contentType,
      Metadata: object.metadata,
    };
  }

  private copyObject(input: Record<string, unknown>): unknown {
    // CopySource is "bucket/key" (URL-encoded in real S3; plain here).
    const copySource = asString(input.CopySource);
    const [sourceBucket, sourceKey] = copySource?.split("/") ?? [];
    if (!sourceBucket || !sourceKey) {
      throw new Error(`InMemoryS3: bad CopySource ${String(copySource)}`);
    }
    const source = this.requireObject({
      Bucket: sourceBucket,
      Key: sourceKey,
    }).object;

    const destBucketName = asString(input.Bucket);
    const destKey = asString(input.Key);
    if (!destBucketName || !destKey) {
      throw new Error("InMemoryS3: CopyObject without Bucket/Key");
    }
    const etag = `etag-${++this.etagCounter}`;
    this.store(destBucketName).set(destKey, {
      body: source.body,
      contentType: source.contentType,
      metadata:
        input.MetadataDirective === "REPLACE"
          ? (asStringRecord(input.Metadata) ?? {})
          : source.metadata,
      etag,
    });
    return { CopyObjectResult: { ETag: `"${etag}"` } };
  }

  private deleteObject(input: Record<string, unknown>): unknown {
    const bucketName = asString(input.Bucket);
    const key = asString(input.Key);
    if (!bucketName || !key) {
      throw new Error("InMemoryS3: DeleteObject without Bucket/Key");
    }
    // Idempotent, like S3.
    this.buckets.get(bucketName)?.delete(key);
    return {};
  }

  private listObjectsV2(input: Record<string, unknown>): unknown {
    const bucketName = asString(input.Bucket);
    if (!bucketName) {
      throw new Error("InMemoryS3: ListObjectsV2 without Bucket");
    }
    const bucket = this.store(bucketName);
    const prefix = asString(input.Prefix) ?? "";
    const maxKeys = typeof input.MaxKeys === "number" ? input.MaxKeys : 1000;
    // ContinuationToken is the index into the sorted key list.
    const token = asString(input.ContinuationToken);
    const start = token !== undefined ? parseInt(token, 10) : 0;

    const keys = [...bucket.keys()].filter((k) => k.startsWith(prefix)).sort();
    const page = keys.slice(start, start + maxKeys);
    const truncated = start + maxKeys < keys.length;
    return {
      Contents: page.map((key) => ({ Key: key })),
      IsTruncated: truncated,
      ...(truncated ? { NextContinuationToken: String(start + maxKeys) } : {}),
    };
  }
}
