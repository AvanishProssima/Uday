import { connectorsConfig } from "@connectors/connectors/shared/config";
import { getConnectorsStorage } from "@connectors/lib/file_storage";
import logger from "@connectors/logger/logger";
import type { ModelId } from "@connectors/types";

/**
 * The Notion accessibility-check file format (D0, issue #53).
 *
 * One module owns both sides of the format: the operator script writes CSV
 * chunks carrying the udayInternal marker, and the Temporal activity reads +
 * validates them — through the connectors storage facade, so the whole path
 * runs on STORAGE_BACKEND=gcs (unchanged) or s3. The marker is a security
 * check: the activity refuses to process files it cannot prove Uday wrote.
 */

export const ACCESSIBILITY_CHECK_MARKER = "notion-accessibility-check";

export interface AccessibilityCheckResource {
  resourceId: string;
  resourceType: "page" | "database";
}

// CSV: header row + one "notion_id,type" row per resource.
function resourcesToCsv(resources: AccessibilityCheckResource[]): string {
  const lines = ["notion_id,type"];
  for (const resource of resources) {
    lines.push(`${resource.resourceId},${resource.resourceType}`);
  }
  return lines.join("\n");
}

/**
 * Write one accessibility-check chunk (writer side of the format; used by the
 * operator script). The custom metadata — persisted by both storage backends
 * — is what the reader validates on the other side.
 */
export async function writeAccessibilityCheckChunk({
  chunk,
  chunkIndex,
  connectorId,
  gcsPrefix,
}: {
  chunk: AccessibilityCheckResource[];
  chunkIndex: number;
  connectorId: ModelId;
  gcsPrefix: string;
}): Promise<string> {
  if (chunk.length === 0) {
    throw new Error(
      `Empty chunk at index ${chunkIndex} - this should never happen`
    );
  }

  const bucketName = connectorsConfig.getUdayTmpSyncBucketName();
  const filePath = `${gcsPrefix}/chunk_${chunkIndex}.csv`;

  await getConnectorsStorage()
    .file(bucketName, filePath)
    .save(resourcesToCsv(chunk), {
      contentType: "text/csv",
      metadata: {
        udayInternal: ACCESSIBILITY_CHECK_MARKER,
        connectorId: connectorId.toString(),
        chunkIndex: chunkIndex.toString(),
        resourceCount: chunk.length.toString(),
      },
    });

  return filePath;
}

/**
 * Read and validate an accessibility-check chunk (reader side of the format;
 * the Temporal activity). Refuses files that do not carry the Uday marker,
 * are empty, or contain no valid resources.
 */
export async function getResourcesFromGCSFile({
  gcsFilePath,
}: {
  gcsFilePath: string;
}): Promise<AccessibilityCheckResource[]> {
  const localLogger = logger.child({ gcsFilePath });

  const bucketName = connectorsConfig.getUdayTmpSyncBucketName();

  try {
    const file = getConnectorsStorage().file(bucketName, gcsFilePath);
    const metadata = await file.getMetadata();

    // Check if this is a Uday internal file
    if (metadata.metadata?.udayInternal !== ACCESSIBILITY_CHECK_MARKER) {
      throw new Error(
        "Invalid file: not a Uday internal accessibility check file"
      );
    }

    const content = (await file.download()) ?? Buffer.from([]);

    const lines = content.toString().trim().split("\n");

    // Validate file has content (at least header + 1 data line)
    if (lines.length < 2) {
      throw new Error(
        `GCS file ${gcsFilePath} is empty or only contains header`
      );
    }

    const resources: AccessibilityCheckResource[] = [];

    // Skip header
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.trim()) {
        continue;
      }

      const [resourceId, resourceType] = line.split(",").map((s) => s.trim());
      if (
        resourceId &&
        (resourceType === "page" || resourceType === "database")
      ) {
        resources.push({
          resourceId,
          resourceType,
        });
      }
    }

    // Ensure we found at least one valid resource
    if (resources.length === 0) {
      throw new Error(`No valid resources found in GCS file ${gcsFilePath}`);
    }

    localLogger.info(
      { resourceCount: resources.length },
      "[NOTION_RESOURCE_CHECK] Loaded resources from GCS file"
    );

    return resources;
  } catch (error) {
    localLogger.error({ error }, "Failed to read resources from GCS file");
    // Preserve the underlying cause (validation vs storage failure) for
    // callers while keeping the path-bearing message.
    throw new Error(`Failed to read GCS file: ${gcsFilePath}`, {
      cause: error,
    });
  }
}
