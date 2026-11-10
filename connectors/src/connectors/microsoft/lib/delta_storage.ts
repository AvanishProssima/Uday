import type { DriveItem } from "@connectors/connectors/microsoft/lib/types";
import { connectorsConfig } from "@connectors/connectors/shared/config";
import {
  getConnectorsStorage,
  type StorageFileHandle,
} from "@connectors/lib/file_storage";
import type { ModelId } from "@connectors/types";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { parser } from "stream-json";
import Assembler from "stream-json/Assembler";

/**
 * The Microsoft delta-sync file format (D0, issue #53).
 *
 * One module owns the format: streaming JSON write of the delta data and
 * streaming read-back, through the connectors storage facade
 * (STORAGE_BACKEND=gcs unchanged | s3). Streaming on BOTH sides is
 * deliberate: the delta can exceed JavaScript's ~512MB string limit, so it
 * is never fully stringified or buffered.
 */

// Delta data stored in object storage for Microsoft incremental sync batch
// processing.
export interface DeltaDataInGCS {
  deltaLink: string;
  rootNodeIds: string[];
  sortedChangedItems: DriveItem[];
  totalItems: number;
}

// D0: the connectors storage facade (STORAGE_BACKEND switch) replaces the
// direct GCS bucket singleton.
export function deltaSyncFile(gcsFilePath: string): StorageFileHandle {
  return getConnectorsStorage().file(
    connectorsConfig.getUdayTmpSyncBucketName(),
    gcsFilePath
  );
}

// Creates a readable stream that yields JSON chunks for DeltaDataInGCS.
// This avoids calling JSON.stringify on the entire object, which can fail
// with "Invalid string length" for large arrays (JavaScript string limit ~512MB).
export function createDeltaJsonStream(
  deltaLink: string,
  rootNodeIds: string[],
  sortedChangedItems: DriveItem[],
  totalItems: number
): Readable {
  let index = 0;
  let sentHeader = false;
  let sentFooter = false;

  return new Readable({
    read() {
      if (!sentHeader) {
        // Write the opening of the JSON object and all fields except the array items
        const header =
          `{"deltaLink":${JSON.stringify(deltaLink)}` +
          `,"rootNodeIds":${JSON.stringify(rootNodeIds)}` +
          `,"totalItems":${totalItems}` +
          `,"sortedChangedItems":[`;
        this.push(header);
        sentHeader = true;
        return;
      }

      if (index < sortedChangedItems.length) {
        // Write each item individually (each item is small enough to stringify)
        const prefix = index > 0 ? "," : "";
        this.push(prefix + JSON.stringify(sortedChangedItems[index]));
        index++;
        return;
      }

      if (!sentFooter) {
        // Close the array and object
        this.push("]}");
        sentFooter = true;
        return;
      }

      // Signal end of stream
      this.push(null);
    },
  });
}

// Reads delta data from storage using streaming JSON parsing.
// This avoids calling buffer.toString() which can fail with "Invalid string length"
// for very large files (JavaScript string limit ~512MB).
// Narrows the assembled stream-json value to DeltaDataInGCS ([GEN4]: no
// cast — the fields the consumers destructure must be present and typed).
function isDeltaData(value: unknown): value is DeltaDataInGCS {
  return (
    typeof value === "object" &&
    value !== null &&
    "deltaLink" in value &&
    "rootNodeIds" in value &&
    "sortedChangedItems" in value &&
    "totalItems" in value
  );
}

// Uses stream-json's Assembler to reconstruct the object from a token stream.
export async function readDeltaFromGCSStream(
  file: StorageFileHandle
): Promise<DeltaDataInGCS> {
  const readStream = file.createReadStream();
  const jsonParser = parser();

  try {
    const assembler = Assembler.connectTo(jsonParser);
    const done = new Promise<DeltaDataInGCS>((resolve, reject) => {
      assembler.on("done", (asm: Assembler) => {
        if (isDeltaData(asm.current)) {
          resolve(asm.current);
          return;
        }
        reject(new Error("Delta file stream assembled an unexpected shape"));
      });
      jsonParser.on("error", reject);
    });

    // `pipeline()` ensures both streams are torn down on error or completion, releasing the
    // underlying TLS socket back to the agent pool.
    const [, result] = await Promise.all([
      pipeline(readStream, jsonParser),
      done,
    ]);
    return result;
  } finally {
    readStream.destroy();
    jsonParser.destroy();
  }
}

/**
 * Write the delta data to storage, streaming both directions (the writer
 * side of the format). `pipeline` resolves only after the storage backend
 * confirms the upload — the facade's write-stream lifecycle guarantees it.
 */
export async function saveDeltaDataToStorage({
  connectorId,
  deltaLink,
  driveId,
  gcsFilePath,
  rootNodeIds,
  sortedChangedItems,
  timestamp,
  totalItems,
}: {
  connectorId: ModelId;
  deltaLink: string;
  driveId: string;
  gcsFilePath: string;
  rootNodeIds: string[];
  sortedChangedItems: DriveItem[];
  timestamp: number;
  totalItems: number;
}): Promise<void> {
  // Use streaming JSON write to avoid "Invalid string length" error
  // when the delta data is too large to stringify at once.
  const jsonStream = createDeltaJsonStream(
    deltaLink,
    rootNodeIds,
    sortedChangedItems,
    totalItems
  );

  const writeStream = deltaSyncFile(gcsFilePath).createWriteStream({
    contentType: "application/json",
    metadata: {
      connectorId: connectorId.toString(),
      driveId,
      timestamp: timestamp.toString(),
      type: "microsoft-delta-sync",
    },
  });

  await pipeline(jsonStream, writeStream);
}
