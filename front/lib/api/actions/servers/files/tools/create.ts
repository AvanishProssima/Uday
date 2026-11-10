import { MCPError } from "@app/lib/actions/mcp_errors";
import type { ToolGeneratedFilePathType } from "@app/lib/actions/mcp_internal_actions/output_schemas";
import type {
  ToolHandlerExtra,
  ToolHandlerResult,
} from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { CREATE_CONTENT_MAX_BYTES } from "@app/lib/api/actions/servers/files/metadata";
import {
  getUdayFileSystemForAgentLoop,
  requireAgentLoopConversation,
  scopedPathsFromArgs,
} from "@app/lib/api/actions/servers/files/tools/agent_loop_fs";
import {
  frameSourceUpdatedNotice,
  isReadableAsText,
} from "@app/lib/api/actions/servers/files/tools/utils";
import { FRAME_SOURCE_MAX_BYTES } from "@app/lib/api/actions/servers/interactive_content/metadata";
import { getFilePreviewDirectiveInstruction } from "@app/lib/markdown/file_preview";
import {
  isAllSupportedFileContentType,
  isInteractiveContentType,
  stripMimeParameters,
} from "@app/types/files";
import { Err, Ok } from "@app/types/shared/result";
import { INTERNAL_MIME_TYPES } from "@uday-tt/client";

/**
 * The handler utf8-encodes `content` unconditionally, so a binary content
 * type here would store text bytes (page HTML, a base64 string, ...) under a
 * binary MIME — a file the viewer and every downstream consumer decode
 * wrongly (the broken-image bug class). Reject up front with the sanctioned
 * alternatives instead.
 */
export function binaryContentTypeRejectedError(contentType: string): MCPError {
  return new MCPError(
    `\`files__create\` accepts UTF-8 text content only — \`${contentType}\` is a ` +
      `binary content type and was rejected (the content would be stored as text, ` +
      `never decoded, producing an unreadable file). To share an image or screenshot ` +
      `with the user, return it directly in your tool output — it is uploaded and ` +
      `rendered in the conversation automatically. To store a binary file, use ` +
      `\`files__upload_from_url\` with a public HTTPS URL.`,
    { tracked: false }
  );
}

export async function createHandler(
  {
    path,
    content,
    content_type,
  }: { path: string; content: string; content_type: string },
  { auth, runContext }: ToolHandlerExtra
): Promise<ToolHandlerResult> {
  const conversationRes = requireAgentLoopConversation({ runContext });
  if (conversationRes.isErr()) {
    return conversationRes;
  }

  if (!isReadableAsText(content_type)) {
    return new Err(binaryContentTypeRejectedError(content_type));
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

  // Check existence before writing so we can report "Created" vs "Updated".
  const statResult = await udayFs.stat(path);
  const exists = statResult.isOk() && statResult.value !== null;

  let isFrameSourceOverwrite = false;
  let writeContentType = content_type;

  if (statResult.isOk() && statResult.value !== null) {
    const existingMimeType = stripMimeParameters(statResult.value.contentType);
    if (isInteractiveContentType(existingMimeType)) {
      isFrameSourceOverwrite = true;
      // Keep the frame content type on the mount so the file stays recognized as a Frame.
      writeContentType = statResult.value.contentType;
    }
  }

  const contentBuffer = Buffer.from(content, "utf8");
  const maxBytes = isFrameSourceOverwrite
    ? FRAME_SOURCE_MAX_BYTES
    : CREATE_CONTENT_MAX_BYTES;
  if (contentBuffer.byteLength > maxBytes) {
    return new Err(
      new MCPError(`Content exceeds the ${maxBytes / 1024} KB limit.`, {
        tracked: false,
      })
    );
  }

  const writeResult = await udayFs.write(path, contentBuffer, writeContentType);
  if (writeResult.isErr()) {
    const err = writeResult.error;
    switch (err.code) {
      case "legacy_path":
      case "unauthorized":
        return new Err(new MCPError(err.message, { tracked: false }));

      case "invalid_path":
        return new Err(
          new MCPError(`Invalid path: \`${path}\`.`, { tracked: false })
        );

      default:
        return new Err(
          new MCPError(`Failed to write file \`${path}\`: ${err.message}`)
        );
    }
  }

  const fileName = path.split("/").pop() ?? path;
  const sizeKb = Math.ceil(contentBuffer.byteLength / 1024);
  const verb = exists ? "Updated" : "Created";

  if (isFrameSourceOverwrite) {
    return new Ok([
      {
        type: "text",
        text: `Updated \`${path}\` (${sizeKb} KB). ${frameSourceUpdatedNotice()}`,
      },
    ]);
  }

  const items: Array<
    | { type: "text"; text: string }
    | { type: "resource"; resource: ToolGeneratedFilePathType }
  > = [
    {
      type: "text",
      text:
        `${verb} \`${path}\` (${content_type}, ${sizeKb} KB). ` +
        getFilePreviewDirectiveInstruction({
          contentType: content_type,
          path,
          title: fileName,
        }),
    },
  ];

  if (isAllSupportedFileContentType(content_type)) {
    items.push({
      type: "resource",
      resource: {
        text: `${verb} \`${path}\``,
        uri: path,
        mimeType: INTERNAL_MIME_TYPES.TOOL_OUTPUT.FILE_PATH,
        path,
        title: fileName,
        contentType: content_type,
      },
    });
  }

  return new Ok(items);
}
