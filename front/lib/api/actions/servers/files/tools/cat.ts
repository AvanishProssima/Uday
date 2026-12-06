import { FILE_OFFLOAD_TEXT_SIZE_BYTES } from "@app/lib/actions/action_output_limits";
import { MCPError } from "@app/lib/actions/mcp_errors";
import type {
  ToolHandlerExtra,
  ToolHandlerResult,
} from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { CAT_LINES_DEFAULT } from "@app/lib/api/actions/servers/files/metadata";
import {
  getUdayFileSystemForAgentLoop,
  requireAgentLoopConversation,
  scopedPathsFromArgs,
} from "@app/lib/api/actions/servers/files/tools/agent_loop_fs";
import {
  hasGenericContentTypeLabel,
  readHeadBytes,
  resolveCatReadAction,
} from "@app/lib/api/actions/servers/files/tools/content_sniff";
import { isReadableAsText } from "@app/lib/api/actions/servers/files/tools/utils";
import { isLLMVisionSupportedImageContentType } from "@app/types/files";
import { Err, Ok } from "@app/types/shared/result";
import { assertNever } from "@app/types/shared/utils/assert_never";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { INTERNAL_MIME_TYPES } from "@uday-tt/client";
import * as readline from "readline";
import type { Readable } from "stream";

const CAT_IMAGE_MAX_BYTES = 2 * 1024 * 1024; // 2 MB vision limit.

function catImage(
  filePath: string,
  {
    path,
    mimeType,
    sizeBytes,
  }: { path: string; mimeType: string; sizeBytes: number }
): ToolHandlerResult {
  if (sizeBytes > CAT_IMAGE_MAX_BYTES) {
    return new Ok([
      {
        type: "text",
        text:
          `\`${path}\` is an image (${Math.ceil(sizeBytes / 1024)} KB) ` +
          `that exceeds the ${CAT_IMAGE_MAX_BYTES / 1024} KB vision limit and cannot be displayed.`,
      },
    ]);
  }

  return new Ok([
    {
      type: "resource",
      resource: {
        uri: `uday://files/${path}`,
        mimeType: INTERNAL_MIME_TYPES.TOOL_OUTPUT.MODEL_VISION_IMAGE,
        text: "" as const,
        filePath,
        imageContentType: mimeType,
      },
    },
  ]);
}

async function catText(
  stream: Readable,
  path: string,
  startLine: number,
  maxLines: number,
  fileSizeBytes: number
): Promise<ToolHandlerResult> {
  const lines: string[] = [];
  let lineNumber = 0;
  let byteCount = 0;
  let byteCapped = false;
  let totalLines = 0;

  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  try {
    for await (const line of rl) {
      lineNumber++;

      if (lineNumber < startLine) {
        continue;
      }

      totalLines++;

      const lineWithNumber = `${lineNumber}: ${line}`;
      const lineBytes = Buffer.byteLength(lineWithNumber + "\n", "utf8");

      if (byteCount + lineBytes > FILE_OFFLOAD_TEXT_SIZE_BYTES) {
        if (lines.length === 0) {
          // Truncate the oversized line to the byte limit so we don't send huge payloads.
          const truncated = Buffer.from(lineWithNumber, "utf8")
            .slice(0, FILE_OFFLOAD_TEXT_SIZE_BYTES)
            .toString("utf8");
          lines.push(truncated);
        }
        byteCapped = true;
        break;
      }

      lines.push(lineWithNumber);
      byteCount += lineBytes;

      if (totalLines >= maxLines) {
        break;
      }
    }
  } catch (err) {
    return new Err(
      new MCPError(
        `Failed to read file \`${path}\`: ${normalizeError(err).message}`
      )
    );
  }

  rl.close();

  if (lines.length === 0) {
    if (startLine > 1) {
      return new Ok([
        {
          type: "text",
          text: `No lines found at offset ${startLine} in \`${path}\`.`,
        },
      ]);
    }
    return new Ok([{ type: "text", text: `\`${path}\` is empty.` }]);
  }

  const endLine = startLine + lines.length - 1;
  let text = lines.join("\n");

  const kb = FILE_OFFLOAD_TEXT_SIZE_BYTES / 1024;
  const fileSizeKb = Math.ceil(fileSizeBytes / 1024);

  if (byteCapped) {
    text +=
      `\n\n[Truncated at ${kb}KB. File is ${fileSizeKb}KB.` +
      ` Showing lines ${startLine}-${endLine}.` +
      ` Use offset=${endLine + 1} to read more.]`;
  } else if (totalLines >= maxLines) {
    text += `\n\n[Showing lines ${startLine}-${endLine}. Use offset=${endLine + 1} to read more.]`;
  }

  return new Ok([{ type: "text", text }]);
}

export async function catHandler(
  { path, offset, limit }: { path: string; offset?: number; limit?: number },
  { auth, runContext }: ToolHandlerExtra
): Promise<ToolHandlerResult> {
  const conversationRes = requireAgentLoopConversation({ runContext });
  if (conversationRes.isErr()) {
    return conversationRes;
  }

  const fsResult = await getUdayFileSystemForAgentLoop(
    auth,
    conversationRes.value,
    scopedPathsFromArgs(path)
  );
  if (fsResult.isErr()) {
    return fsResult;
  }

  const udayFs = fsResult.value;

  const statResult = await udayFs.stat(path);
  if (statResult.isErr()) {
    return new Err(new MCPError(statResult.error.message, { tracked: false }));
  }

  if (statResult.value === null) {
    return new Err(
      new MCPError(`File not found: \`${path}\`.`, { tracked: false })
    );
  }

  const { contentType, sizeBytes } = statResult.value;

  if (isLLMVisionSupportedImageContentType(contentType)) {
    return catImage(path, { path, mimeType: contentType, sizeBytes });
  }

  let mimeType = contentType;
  let readableAsText = isReadableAsText(mimeType);
  let sniffedBinaryType: string | null = null;
  if (!readableAsText && hasGenericContentTypeLabel(mimeType)) {
    // Files written into the sandbox mount carry no content-type label
    // (Mountpoint uploads objects bare), so stat defaults them to
    // application/octet-stream. Inspect the contents before refusing —
    // this gate is the read path for every cross-agent page image.
    const head = await readHeadBytes(udayFs, path);
    const action = resolveCatReadAction({ head, fileName: path });
    switch (action.kind) {
      case "vision-image":
        return catImage(path, {
          path,
          mimeType: action.contentType,
          sizeBytes,
        });
      case "text":
        readableAsText = true;
        break;
      case "binary":
        sniffedBinaryType = action.contentType;
        break;
      default:
        assertNever(action);
    }
  }

  if (!readableAsText) {
    // The extract hint belongs to the sniffed path only — labeled files keep
    // byte-identical prior behavior.
    const hint =
      sniffedBinaryType === "application/pdf"
        ? " Use `files__extract_text` to pull its text."
        : "";
    return new Ok([
      {
        type: "text",
        text: `\`${path}\` is a binary file (${
          sniffedBinaryType ?? mimeType
        }) and cannot be read as text.${hint}`,
      },
    ]);
  }

  const readResult = await udayFs.read(path);
  if (readResult.isErr()) {
    return new Err(new MCPError(readResult.error.message, { tracked: false }));
  }

  if (readResult.value === null) {
    return new Err(
      new MCPError(`File not found: \`${path}\`.`, { tracked: false })
    );
  }

  return catText(
    readResult.value, // Readable stream. readline will stop early when limit is reached
    path,
    offset ?? 1,
    limit ?? CAT_LINES_DEFAULT,
    sizeBytes
  );
}
