import { catHandler } from "@app/lib/api/actions/servers/files/tools/cat";
import {
  makeExtra,
  setupProjectConversation,
} from "@app/tests/utils/conversation_test_factories";
import { fileStorageMock } from "@app/tests/utils/mocks/file_storage";
import { INTERNAL_MIME_TYPES } from "@uday-tt/client";
import { beforeEach, describe, expect, it } from "vitest";

// Files written into the sandbox mount arrive with no informative label —
// Mountpoint writes bare objects and S3 stores them as binary/octet-stream
// (live-proven on the PO page objects); the backend's application/octet-stream
// fallback covers fully-absent headers. The suite pins both sides of the
// gate: labeled files keep their exact prior behavior, unlabeled files are
// recovered from their contents (the PO/MA cross-agent page-image flow).

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("rest-of-a-real-png", "ascii"),
]);

// imageContentType rides the vision-image resource shape but the generic
// ToolHandlerResult resource union does not surface it; narrow with an
// `in` guard (GEN4: no non-type-safe `as`).
function visionImageContentType(resource: unknown): unknown {
  if (
    typeof resource === "object" &&
    resource !== null &&
    "imageContentType" in resource
  ) {
    return resource.imageContentType;
  }
  return undefined;
}

describe("catHandler content-type gating", () => {
  beforeEach(() => {
    fileStorageMock.reset();
    fileStorageMock.setFileExists(() => true);
  });

  it("emits a vision block for a labeled image (unchanged)", async () => {
    fileStorageMock.setFileMetadata((filePath) =>
      filePath.endsWith(".png")
        ? { contentType: "image/png", size: "2048" }
        : null
    );
    fileStorageMock.setFileContent(() => PNG_BYTES);

    const { auth, conversation } = await setupProjectConversation();

    const result = await catHandler(
      { path: `conversation-${conversation.sId}/page_1.png` },
      makeExtra(auth, conversation)
    );

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value[0]?.type).toBe("resource");
      if (result.value[0]?.type === "resource") {
        expect(result.value[0].resource.mimeType).toBe(
          INTERNAL_MIME_TYPES.TOOL_OUTPUT.MODEL_VISION_IMAGE
        );
        expect(visionImageContentType(result.value[0].resource)).toBe(
          "image/png"
        );
      }
    }
  });

  it("emits a vision block for an UNLABELED image sniffed from its bytes", async () => {
    // The reported failure: sandbox-written PNGs carry binary/octet-stream
    // (S3's stored default when Mountpoint writes without a Content-Type —
    // live-proven on the PO page objects), so files__cat answered "binary
    // file" and the reader agent never saw the page. The bytes identify
    // the PNG.
    fileStorageMock.setFileMetadata(() => ({
      contentType: "binary/octet-stream",
      size: "2048",
    }));
    fileStorageMock.setFileContent(() => PNG_BYTES);

    const { auth, conversation } = await setupProjectConversation();

    const result = await catHandler(
      { path: `conversation-${conversation.sId}/page_1` },
      makeExtra(auth, conversation)
    );

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value[0]?.type).toBe("resource");
      if (result.value[0]?.type === "resource") {
        expect(visionImageContentType(result.value[0].resource)).toBe(
          "image/png"
        );
      }
    }
  });

  it("reads an unlabeled text file saved from the sandbox", async () => {
    fileStorageMock.setFileMetadata(() => ({
      contentType: "binary/octet-stream",
      size: "14",
    }));
    fileStorageMock.setFileContent(() => Buffer.from("col1,col2\n1,2\n"));

    const { auth, conversation } = await setupProjectConversation();

    const result = await catHandler(
      { path: `conversation-${conversation.sId}/table.csv` },
      makeExtra(auth, conversation)
    );

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value[0]?.type).toBe("text");
      if (result.value[0]?.type === "text") {
        expect(result.value[0].text).toContain("1: col1,col2");
      }
    }
  });

  it("refuses an unlabeled pdf honestly (magic typed, extract_text hinted)", async () => {
    fileStorageMock.setFileMetadata(() => ({
      contentType: "binary/octet-stream",
      size: "4096",
    }));
    fileStorageMock.setFileContent(() =>
      Buffer.from("%PDF-1.7\nbinary-bytes", "ascii")
    );

    const { auth, conversation } = await setupProjectConversation();

    const result = await catHandler(
      { path: `conversation-${conversation.sId}/scan` },
      makeExtra(auth, conversation)
    );

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value[0]?.type).toBe("text");
      if (result.value[0]?.type === "text") {
        expect(result.value[0].text).toMatch(
          /binary file \(application\/pdf\)/
        );
        expect(result.value[0].text).toContain("files__extract_text");
      }
    }
  });

  it("still refuses unidentifiable byte garbage", async () => {
    fileStorageMock.setFileMetadata(() => ({
      contentType: "application/octet-stream",
      size: "512",
    }));
    fileStorageMock.setFileContent(() =>
      Buffer.from([0x00, 0x01, 0x02, 0x00, 0xfe, 0xff])
    );

    const { auth, conversation } = await setupProjectConversation();

    const result = await catHandler(
      { path: `conversation-${conversation.sId}/data.bin` },
      makeExtra(auth, conversation)
    );

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value[0]?.type).toBe("text");
      if (result.value[0]?.type === "text") {
        expect(result.value[0].text).toMatch(/binary file/);
      }
    }
  });

  it("keeps refusing a labeled non-image binary without sniffing", async () => {
    fileStorageMock.setFileMetadata((filePath) =>
      filePath.endsWith(".pdf")
        ? { contentType: "application/pdf", size: "1024" }
        : null
    );
    fileStorageMock.setFileContent(() =>
      Buffer.from("%PDF-1.7\nbinary-bytes", "ascii")
    );

    const { auth, conversation } = await setupProjectConversation();

    const result = await catHandler(
      { path: `conversation-${conversation.sId}/doc.pdf` },
      makeExtra(auth, conversation)
    );

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value[0]?.type).toBe("text");
      if (result.value[0]?.type === "text") {
        expect(result.value[0].text).toMatch(
          /binary file \(application\/pdf\)/
        );
        // The extract hint belongs to the sniffed (generic-label) path only —
        // labeled files keep byte-identical prior behavior.
        expect(result.value[0].text).not.toContain("files__extract_text");
      }
    }
  });
});
