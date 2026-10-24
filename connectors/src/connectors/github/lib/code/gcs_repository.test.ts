import {
  DIRECTORY_PLACEHOLDER_FILE,
  GCSRepositoryManager,
} from "@connectors/connectors/github/lib/code/gcs_repository";
import { getCodeDirInternalId } from "@connectors/connectors/github/lib/utils";
import { InMemoryS3 } from "@connectors/lib/testing/in_memory_s3";
import { Readable } from "stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// D0 path coverage: the github code repository manager writes files, index
// files, and directory placeholders through STORAGE_BACKEND=s3 — and the
// index files VALIDATE their udayInternalMarker/gcsBasePath metadata on
// read-back. This is the review's dropped-metadata P1 proven fixed on the
// exact path that motivated it (validateIndexFile used to reject every
// generated index).

const BUCKET_ENV = "UDAY_TMP_SYNC_BUCKET_NAME";

describe("GCSRepositoryManager on STORAGE_BACKEND=s3 (D0)", () => {
  let previousBucket: string | undefined;
  let previousBackend: string | undefined;
  let previousRegion: string | undefined;

  beforeEach(async () => {
    previousBucket = process.env[BUCKET_ENV];
    previousBackend = process.env.STORAGE_BACKEND;
    previousRegion = process.env.AWS_REGION;
    process.env[BUCKET_ENV] = "tmp-sync-test";
    process.env.STORAGE_BACKEND = "s3";
    process.env.AWS_REGION = "ap-southeast-2";

    const mod = await import("@connectors/lib/file_storage");
    mod.setS3ClientFactoryForTests(() => fake);
    mod.setS3UploadBuilderForTests(
      async ({ bucketName, key, body, contentType, metadata }) => {
        const { PutObjectCommand } = await import("@aws-sdk/client-s3");
        const chunks: Buffer[] = [];
        for await (const chunk of body) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        await fake.send(
          new PutObjectCommand({
            Bucket: bucketName,
            Key: key,
            Body: Buffer.concat(chunks),
            ContentType: contentType,
            Metadata: metadata,
          })
        );
        return { done: async () => undefined, abort: async () => undefined };
      }
    );
  });

  afterEach(async () => {
    for (const [key, value] of [
      [BUCKET_ENV, previousBucket],
      ["STORAGE_BACKEND", previousBackend],
      ["AWS_REGION", previousRegion],
    ] as const) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    const mod = await import("@connectors/lib/file_storage");
    mod.setS3UploadBuilderForTests(null);
  });

  const fake = new InMemoryS3();

  it("uploadFile -> downloadFile round-trip with custom metadata", async () => {
    const manager = new GCSRepositoryManager();
    await manager.uploadFile("repo/src/a.ts", "console.log(1);", {
      contentType: "text/plain",
      metadata: { udayInternalMarker: "x", repoId: "9" },
    });

    const content = await manager.downloadFile("repo/src/a.ts");
    expect(content.toString()).toBe("console.log(1);");

    const stored = fake.objects("tmp-sync-test").get("repo/src/a.ts");
    expect(stored?.metadata).toEqual({ udayInternalMarker: "x", repoId: "9" });
  });

  it("createIndexFiles -> readFilesFromIndex/readDirectoriesFromIndex round-trip (markers validated)", async () => {
    const manager = new GCSRepositoryManager();
    const basePath = "gh/9/101";
    const repoId = 101;

    // A file and a directory placeholder to index.
    await manager.uploadFile(`${basePath}/src/main.ts`, "x", {
      contentType: "text/plain",
    });
    await manager.createDirectoryPlaceholder(basePath, "src/nested");

    const indexPaths = await manager.createIndexFiles(basePath, repoId);
    expect(indexPaths.length).toBe(2); // one file chunk + one directory chunk

    // The file index validates and lists the uploaded file.
    const fileIndexPath = indexPaths.find((p) => p.includes("_files_"));
    if (!fileIndexPath) {
      throw new Error("no file index in results");
    }
    const files = await manager.readFilesFromIndex(fileIndexPath, basePath);
    expect(files.map((f) => f.relativePath)).toContain("src/main.ts");

    // The directory index validates and lists the placeholder's directory.
    const dirIndexPath = indexPaths.find((p) => p.includes("_directories_"));
    if (!dirIndexPath) {
      throw new Error("no directory index in results");
    }
    const dirs = await manager.readDirectoriesFromIndex({
      indexPath: dirIndexPath,
      expectedGcsBasePath: basePath,
    });
    const dir = dirs[0];
    if (!dir) {
      throw new Error("no directory in index");
    }
    expect(dir.dirPath).toBe("src/nested");
    expect(dir.internalId).toBe(getCodeDirInternalId(repoId, "src/nested"));

    // The generated index files carry the marker metadata in S3.
    for (const p of indexPaths) {
      const stored = fake.objects("tmp-sync-test").get(p);
      expect(stored?.metadata?.udayInternalMarker).toBe(
        "UDAY_INTERNAL_INDEX_v1"
      );
      expect(stored?.metadata?.gcsBasePath).toBe(basePath);
      expect(stored?.contentType).toBe("application/json");
    }
  });

  it("readFilesFromIndex rejects a markerless index (the review's failure mode)", async () => {
    const manager = new GCSRepositoryManager();
    const basePath = "gh/9/102";
    // Write a plausible index body WITHOUT the marker metadata.
    await manager.uploadFile(
      `${basePath}/._uday_internal_index_files_0.json`,
      JSON.stringify({ files: [{ gcsPath: "x", relativePath: "x" }] }),
      { contentType: "application/json" }
    );

    await expect(
      manager.readFilesFromIndex(
        `${basePath}/._uday_internal_index_files_0.json`,
        basePath
      )
    ).rejects.toThrow(/not a Uday internal index file/i);
  });

  it("uploadFileStream: buffered small path and streaming large path both store", async () => {
    const manager = new GCSRepositoryManager();

    // Small (< 2MB threshold): buffered + retried path. Chunks must be
    // Buffers (the manager concatenates them raw).
    await manager.uploadFileStream(
      "repo/small.bin",
      Readable.from([Buffer.from("s")]),
      {
        size: 10,
        contentType: "application/octet-stream",
        metadata: { kind: "small" },
      }
    );
    expect((await manager.downloadFile("repo/small.bin")).toString()).toBe("s");

    // Large (>= 2MB threshold): streams through createWriteStream (upload
    // seam) — size flag drives the branch, the body itself can be small.
    await manager.uploadFileStream(
      "repo/large.bin",
      Readable.from([Buffer.from("l1"), Buffer.from("l2")]),
      {
        size: 3 * 1024 * 1024,
        contentType: "application/octet-stream",
        metadata: { kind: "large" },
      }
    );
    expect((await manager.downloadFile("repo/large.bin")).toString()).toBe(
      "l1l2"
    );
    expect(
      fake.objects("tmp-sync-test").get("repo/large.bin")?.metadata
    ).toEqual({ kind: "large" });
  });

  it("directory placeholders are idempotent", async () => {
    const manager = new GCSRepositoryManager();
    const basePath = "gh/9/103";
    await manager.createDirectoryPlaceholder(basePath, "docs");
    await manager.createDirectoryPlaceholder(basePath, "docs");

    const placeholderKey = `${basePath}/docs/${DIRECTORY_PLACEHOLDER_FILE}`;
    expect(fake.objects("tmp-sync-test").has(placeholderKey)).toBe(true);
  });
});
