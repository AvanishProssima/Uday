import type { DriveItem } from "@connectors/connectors/microsoft/lib/types";
import {
  deltaSyncFile,
  readDeltaFromGCSStream,
  saveDeltaDataToStorage,
} from "@connectors/connectors/microsoft/lib/delta_storage";
import { InMemoryS3 } from "@connectors/lib/testing/in_memory_s3";
import type { StorageFileHandle } from "@connectors/lib/file_storage";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// D0 path coverage: the microsoft delta-sync file streams through
// STORAGE_BACKEND=s3 — streaming JSON write (createWriteStream via the
// upload seam) and streaming read-back (stream-json Assembler). This is the
// exact code path the microsoft delta activity runs, and the upload-lifecycle
// proof for the review's detached-PutObject P1 at the format level.

const BUCKET_ENV = "DUST_TMP_SYNC_BUCKET_NAME";

function driveItem(id: string, name: string): DriveItem {
  // The local DriveItem type adds a REQUIRED (but undefined-able)
  // @microsoft.graph.downloadUrl marker — supply it explicitly, no cast.
  return { id, name, "@microsoft.graph.downloadUrl": undefined };
}

describe("microsoft delta storage on STORAGE_BACKEND=s3 (D0)", () => {
  let previousBucket: string | undefined;
  let previousBackend: string | undefined;
  let previousRegion: string | undefined;

  const fake = new InMemoryS3();

  beforeEach(async () => {
    previousBucket = process.env[BUCKET_ENV];
    previousBackend = process.env.STORAGE_BACKEND;
    previousRegion = process.env.AWS_REGION;
    process.env[BUCKET_ENV] = "tmp-sync-test";
    process.env.STORAGE_BACKEND = "s3";
    process.env.AWS_REGION = "ap-southeast-2";

    const mod = await import("@connectors/lib/file_storage");
    mod.setS3ClientFactoryForTests(() => fake);
    // Streaming writes go through the upload seam: a manual-upload builder
    // that consumes the body and stores via a real PutObject command —
    // the same effect lib-storage's Upload has against the fake.
    mod.setS3UploadBuilderForTests(
      async ({ bucketName, key, body, contentType, metadata }) => {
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

  it("saveDeltaDataToStorage -> readDeltaFromGCSStream streaming round-trip", async () => {
    const sortedChangedItems = [
      driveItem("item-1", "Budget.xlsx"),
      driveItem("item-2", "Notes.md"),
      driveItem("item-3", "Report.docx"),
    ];
    const gcsFilePath =
      "microsoft-delta-sync/5/drive-9/123_delta.json";

    await saveDeltaDataToStorage({
      connectorId: 5,
      deltaLink: "https://graph.microsoft.com/v1.0/delta-link",
      driveId: "drive-9",
      gcsFilePath,
      rootNodeIds: ["root-1", "root-2"],
      sortedChangedItems,
      timestamp: 123,
      totalItems: 3,
    });

    // The stored object carries the delta-sync metadata + JSON content.
    const stored = fake.objects("tmp-sync-test").get(gcsFilePath);
    expect(stored?.contentType).toBe("application/json");
    expect(stored?.metadata?.type).toBe("microsoft-delta-sync");
    expect(stored?.metadata?.driveId).toBe("drive-9");
    expect(stored?.body.toString()).toContain("Budget.xlsx");

    // Streaming read-back reconstructs the full delta object.
    const file: StorageFileHandle = deltaSyncFile(gcsFilePath);
    const delta = await readDeltaFromGCSStream(file);
    expect(delta.deltaLink).toBe("https://graph.microsoft.com/v1.0/delta-link");
    expect(delta.rootNodeIds).toEqual(["root-1", "root-2"]);
    expect(delta.totalItems).toBe(3);
    expect(delta.sortedChangedItems).toHaveLength(3);
    expect(delta.sortedChangedItems[0]?.name).toBe("Budget.xlsx");
  });

  it("a large item set survives the streaming write/read (no string-limit path)", async () => {
    // Enough items to force many stream chunks through the JSON writer.
    const sortedChangedItems = Array.from({ length: 500 }, (_, i) =>
      driveItem(`item-${i}`, `File-${i}.bin`)
    );
    const gcsFilePath = "microsoft-delta-sync/6/d/456_delta.json";

    await saveDeltaDataToStorage({
      connectorId: 6,
      deltaLink: "delta",
      driveId: "d",
      gcsFilePath,
      rootNodeIds: [],
      sortedChangedItems,
      timestamp: 456,
      totalItems: 500,
    });

    const delta = await readDeltaFromGCSStream(deltaSyncFile(gcsFilePath));
    expect(delta.sortedChangedItems).toHaveLength(500);
    expect(delta.sortedChangedItems[499]?.id).toBe("item-499");
  });

  it("deleting the delta file via the facade works (cleanup activity path)", async () => {
    const gcsFilePath = "microsoft-delta-sync/7/d/789_delta.json";
    await saveDeltaDataToStorage({
      connectorId: 7,
      deltaLink: "delta",
      driveId: "d",
      gcsFilePath,
      rootNodeIds: [],
      sortedChangedItems: [driveItem("i", "f")],
      timestamp: 789,
      totalItems: 1,
    });
    await deltaSyncFile(gcsFilePath).delete();
    expect(fake.objects("tmp-sync-test").has(gcsFilePath)).toBe(false);
  });
});
