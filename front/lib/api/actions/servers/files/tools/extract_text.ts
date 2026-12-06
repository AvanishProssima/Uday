import { MCPError } from "@app/lib/actions/mcp_errors";
import type { ToolGeneratedFilePathType } from "@app/lib/actions/mcp_internal_actions/output_schemas";
import type {
  ToolHandlerExtra,
  ToolHandlerResult,
} from "@app/lib/actions/mcp_internal_actions/tool_definition";
import {
  getUdayFileSystemForAgentLoop,
  requireAgentLoopConversation,
  scopedPathsFromArgs,
} from "@app/lib/api/actions/servers/files/tools/agent_loop_fs";
import {
  hasGenericContentTypeLabel,
  isExtractionEligibleContentType,
  readHeadBytes,
  resolveExtractionContentType,
} from "@app/lib/api/actions/servers/files/tools/content_sniff";
import config from "@app/lib/api/config";
import { getFilePreviewDirectiveInstruction } from "@app/lib/markdown/file_preview";
import logger from "@app/logger/logger";
import { Err, Ok } from "@app/types/shared/result";
import {
  collectExtractionOutput,
  isEmptyTextExtraction,
  TextExtraction,
} from "@app/types/shared/text_extraction";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { INTERNAL_MIME_TYPES } from "@uday-tt/client";
import { basename, dirname, extname } from "path";

function deriveExtractedPath(sourcePath: string): string {
  const stem = basename(sourcePath, extname(sourcePath));
  return `${dirname(sourcePath)}/${stem}.extracted.txt`;
}

export async function extractTextHandler(
  { path }: { path: string },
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

  const { contentType } = statResult.value;
  // Image OCR is opt-in here (not on the shared supported list): this tool
  // runs with enableOcr: true and surfaces an honest "returned no text" error
  // for text-less images, where the enableOcr:false ingestion paths would
  // silently emit empty text.
  //
  // Files written into the sandbox mount carry no content-type label
  // (Mountpoint uploads objects bare), so stat defaults them to
  // application/octet-stream and both eligibility gates refuse. Recover the
  // type from the contents (magic bytes) or the file name first.
  let extractionContentType = contentType;
  if (!isExtractionEligibleContentType(extractionContentType)) {
    if (hasGenericContentTypeLabel(extractionContentType)) {
      const head = await readHeadBytes(udayFs, path);
      const resolved = resolveExtractionContentType({ head, fileName: path });
      if (resolved) {
        extractionContentType = resolved;
      }
    }

    if (!isExtractionEligibleContentType(extractionContentType)) {
      const unlabeledSuffix = hasGenericContentTypeLabel(contentType)
        ? " The file carries no content-type label (likely saved from the sandbox), and its contents could not be identified."
        : "";
      return new Err(
        new MCPError(
          `\`${extractionContentType}\` is not supported for text extraction. Supported formats: PDF, DOCX, DOC, PPTX, PPT, XLSX, XLS, and images (PNG, JPEG, GIF, WebP, BMP) via OCR.${unlabeledSuffix}`,
          { tracked: false }
        )
      );
    }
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

  let extractedStream;
  try {
    extractedStream = await new TextExtraction(config.getTextExtractionUrl(), {
      enableOcr: true,
      logger,
    }).fromStream(readResult.value, extractionContentType);
  } catch (err) {
    return new Err(
      new MCPError(`Text extraction failed: ${normalizeError(err).message}`, {
        tracked: true,
      })
    );
  }

  let extractedContent: Buffer;
  try {
    extractedContent = await collectExtractionOutput(extractedStream);
  } catch (err) {
    return new Err(
      new MCPError(
        `Failed to read extracted content: ${normalizeError(err).message}`,
        { tracked: true }
      )
    );
  }

  const outputPath = deriveExtractedPath(path);

  if (isEmptyTextExtraction(extractedContent)) {
    // An empty success is indistinguishable from a broken extraction pipeline
    // (#173: the model read a 0-byte file and answered with no document
    // content), so it must surface as an error instead of a written file.
    return new Err(
      new MCPError(
        `Text extraction returned no text for \`${path}\`. The document may be an image-only scan, or its text layer could not be read.`,
        { tracked: true }
      )
    );
  }

  const writeResult = await udayFs.write(
    outputPath,
    extractedContent,
    "text/plain"
  );
  if (writeResult.isErr()) {
    return new Err(
      new MCPError(
        `Failed to write extracted text to \`${outputPath}\`: ${writeResult.error.message}`,
        { tracked: true }
      )
    );
  }

  const fileName = outputPath.split("/").pop() ?? outputPath;
  const sizeKb = Math.ceil(extractedContent.byteLength / 1024);

  const filePathResource: ToolGeneratedFilePathType = {
    text: `Extracted text from \`${path}\``,
    uri: outputPath,
    mimeType: INTERNAL_MIME_TYPES.TOOL_OUTPUT.FILE_PATH,
    path: outputPath,
    title: fileName,
    contentType: "text/plain",
  };

  return new Ok([
    {
      type: "text",
      text:
        `Extracted text from \`${path}\` to \`${outputPath}\` (${sizeKb} KB). ` +
        getFilePreviewDirectiveInstruction({
          contentType: "text/plain",
          path: outputPath,
          title: fileName,
        }),
    },
    {
      type: "resource",
      resource: filePathResource,
    },
  ]);
}
