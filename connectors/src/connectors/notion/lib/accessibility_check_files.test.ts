import {
  ACCESSIBILITY_CHECK_MARKER,
  getResourcesFromGCSFile,
  writeAccessibilityCheckChunk,
} from "@connectors/connectors/notion/lib/accessibility_check_files";
import { InMemoryS3 } from "@connectors/lib/testing/in_memory_s3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// D0 path coverage: the notion accessibility-check file format writes and
// reads through STORAGE_BACKEND=s3 — the writer's udayInternal marker must
// survive the round-trip (the reader VALIDATES it: this is the review's
// dropped-metadata P1 proven fixed at the format level).

const BUCKET_ENV = "UDAY_TMP_SYNC_BUCKET_NAME";

describe("notion accessibility-check files on STORAGE_BACKEND=s3 (D0)", () => {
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
  });

  afterEach(() => {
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
  });

  const fake = new InMemoryS3();

  it("writeAccessibilityCheckChunk -> getResourcesFromGCSFile round-trip", async () => {
    const filePath = await writeAccessibilityCheckChunk({
      chunk: [
        { resourceId: "page-1", resourceType: "page" },
        { resourceId: "db-1", resourceType: "database" },
      ],
      chunkIndex: 0,
      connectorId: 17,
      gcsPrefix: "notion-check-accessibility/17/run/1",
    });

    expect(filePath).toBe("notion-check-accessibility/17/run/1/chunk_0.csv");

    const resources = await getResourcesFromGCSFile({ gcsFilePath: filePath });
    expect(resources).toEqual([
      { resourceId: "page-1", resourceType: "page" },
      { resourceId: "db-1", resourceType: "database" },
    ]);

    // The marker + chunk metadata persisted as object metadata.
    const stored = fake.objects("tmp-sync-test").get(filePath);
    expect(stored?.contentType).toBe("text/csv");
    expect(stored?.metadata?.udayInternal).toBe(ACCESSIBILITY_CHECK_MARKER);
    expect(stored?.metadata?.chunkIndex).toBe("0");
  });

  it("the reader REJECTS files without the Uday marker", async () => {
    // A file written through the facade but WITHOUT custom metadata — the
    // exact shape the review flagged as silently accepted pre-fix. The
    // reader's marker validation fires and the failure surfaces as the
    // reader's wrapped error.
    const { getConnectorsStorage } = await import(
      "@connectors/lib/file_storage"
    );
    await getConnectorsStorage()
      .file("tmp-sync-test", "unmarked/chunk_0.csv")
      .save("notion_id,type\nx,page", { contentType: "text/csv" });

    await expect(
      getResourcesFromGCSFile({ gcsFilePath: "unmarked/chunk_0.csv" })
    ).rejects.toThrow(/failed to read gcs file/i);
  });

  it("the reader rejects header-only files", async () => {
    const filePath = await writeAccessibilityCheckChunk({
      chunk: [{ resourceId: "only", resourceType: "page" }],
      chunkIndex: 0,
      connectorId: 18,
      gcsPrefix: "p",
    });
    // Overwrite the stored body with a header-only CSV, keeping the marker.
    const stored = fake.objects("tmp-sync-test").get(filePath);
    if (!stored) {
      throw new Error("missing stored object");
    }
    stored.body = Buffer.from("notion_id,type");

    await expect(
      getResourcesFromGCSFile({ gcsFilePath: filePath })
    ).rejects.toThrow(/failed to read gcs file/i);
  });
});
