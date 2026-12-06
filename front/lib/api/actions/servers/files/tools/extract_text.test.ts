import { extractTextHandler } from "@app/lib/api/actions/servers/files/tools/extract_text";
import {
  makeExtra,
  setupProjectConversation,
} from "@app/tests/utils/conversation_test_factories";
import { fileStorageMock } from "@app/tests/utils/mocks/file_storage";
import { textExtractionMock } from "@app/tests/utils/mocks/text_extraction";
import assert from "assert";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The extraction client is the globally-registered singleton mock
// (vite.setup.ts); tests control its output through textExtractionMock.

// Mock config to provide required env vars (same pattern as the
// file-processing suite).
vi.mock("@app/lib/api/config", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@app/lib/api/config")>();
  return {
    ...mod,
    default: {
      ...mod.default,
      getTextExtractionUrl: () => "http://fake-tika:9998",
    },
  };
});

// The global setup mocks the whole text_extraction module with an
// always-true eligibility predicate — that hides the eligibility gate these
// tests exercise. Restore the REAL predicates while keeping the mocked
// TextExtraction client.
vi.mock("@app/types/shared/text_extraction", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@app/types/shared/text_extraction")>();
  const { textExtractionMock } = await import(
    "@app/tests/utils/mocks/text_extraction"
  );
  return {
    ...real,
    TextExtraction: textExtractionMock.mock().TextExtraction,
  };
});

describe("extractTextHandler", () => {
  beforeEach(() => {
    fileStorageMock.reset();
    textExtractionMock.reset();
    textExtractionMock.setOutputChunks([
      "$pdfPage: 0\nSYNTHETIC FACTORY LIMITED",
    ]);
    fileStorageMock.setFileExists(() => true);
    fileStorageMock.setFileMetadata((filePath) =>
      filePath.endsWith(".pdf")
        ? { contentType: "application/pdf", size: "1024" }
        : null
    );
    fileStorageMock.setFileContent((filePath) =>
      filePath.endsWith(".pdf") ? "fake pdf bytes" : null
    );
  });

  it("writes the extracted text and returns a success result", async () => {
    const { auth, conversation } = await setupProjectConversation();

    const result = await extractTextHandler(
      { path: `conversation-${conversation.sId}/PO No. 08231192103468.pdf` },
      makeExtra(auth, conversation)
    );

    assert(result.isOk());
    const saveCalls = fileStorageMock.saveFileCalls.filter((c) =>
      c.filePath.endsWith(".extracted.txt")
    );
    expect(saveCalls).toHaveLength(1);
    expect(String(saveCalls[0]?.content)).toContain(
      "SYNTHETIC FACTORY LIMITED"
    );
    expect(result.value[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("Extracted text"),
    });
  });

  it("OCRs an image: eligibility, extraction, and .extracted.txt sibling", async () => {
    // #531 follow-up: screenshots are the primary agent input; the tool must
    // accept raster images and write their OCR'd text next to the source.
    fileStorageMock.setFileMetadata((filePath) =>
      filePath.endsWith(".png")
        ? { contentType: "image/png", size: "2048" }
        : filePath.endsWith(".pdf")
          ? { contentType: "application/pdf", size: "1024" }
          : null
    );
    fileStorageMock.setFileContent((filePath) =>
      filePath.endsWith(".png") ? "fake png bytes" : null
    );
    textExtractionMock.setOutputChunks(["INR 2,499  TENDER NO 2024/25"]);

    const { auth, conversation } = await setupProjectConversation();

    const result = await extractTextHandler(
      { path: `conversation-${conversation.sId}/Screenshot.png` },
      makeExtra(auth, conversation)
    );

    assert(result.isOk());
    const saveCalls = fileStorageMock.saveFileCalls.filter((c) =>
      c.filePath.endsWith(".extracted.txt")
    );
    expect(saveCalls).toHaveLength(1);
    expect(String(saveCalls[0]?.content)).toContain("TENDER NO 2024/25");
  });

  it("OCRs an UNLABELED sandbox-written image by sniffing its bytes", async () => {
    // Files written into the sandbox mount carry no informative label —
    // Mountpoint writes bare objects and S3 stores them as
    // binary/octet-stream (live-proven on the PO page objects), so both
    // eligibility gates would refuse — the PO/MA page-image flow hit
    // exactly this. The magic bytes identify the PNG.
    fileStorageMock.setFileMetadata(() => ({
      contentType: "binary/octet-stream",
      size: "2048",
    }));
    fileStorageMock.setFileContent(() =>
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from("fake png bytes", "ascii"),
      ])
    );
    textExtractionMock.setOutputChunks(["ITEM QTY UNIT PRICE"]);

    const { auth, conversation } = await setupProjectConversation();

    const result = await extractTextHandler(
      { path: `conversation-${conversation.sId}/page_1` },
      makeExtra(auth, conversation)
    );

    assert(result.isOk());
    const saveCalls = fileStorageMock.saveFileCalls.filter((c) =>
      c.filePath.endsWith(".extracted.txt")
    );
    expect(saveCalls).toHaveLength(1);
    expect(String(saveCalls[0]?.content)).toContain("ITEM QTY UNIT PRICE");
  });

  it("extracts an UNLABELED sandbox-written pdf by its magic bytes", async () => {
    fileStorageMock.setFileMetadata(() => ({
      contentType: "binary/octet-stream",
      size: "1024",
    }));
    fileStorageMock.setFileContent(() =>
      Buffer.from("%PDF-1.7\nfake pdf bytes", "ascii")
    );

    const { auth, conversation } = await setupProjectConversation();

    const result = await extractTextHandler(
      { path: `conversation-${conversation.sId}/po_scan` },
      makeExtra(auth, conversation)
    );

    assert(result.isOk());
    const saveCalls = fileStorageMock.saveFileCalls.filter((c) =>
      c.filePath.endsWith(".extracted.txt")
    );
    expect(saveCalls).toHaveLength(1);
  });

  it("refuses an unlabeled file whose bytes it cannot identify", async () => {
    fileStorageMock.setFileMetadata(() => ({
      contentType: "application/octet-stream",
      size: "512",
    }));
    fileStorageMock.setFileContent(() =>
      Buffer.from([0x00, 0x01, 0x02, 0x00, 0xfe])
    );

    const { auth, conversation } = await setupProjectConversation();

    const result = await extractTextHandler(
      { path: `conversation-${conversation.sId}/blob` },
      makeExtra(auth, conversation)
    );

    assert(result.isErr());
    expect(result.error.message).toMatch(/not supported for text extraction/);
    expect(result.error.message).toMatch(/no content-type label/);
    expect(
      fileStorageMock.saveFileCalls.filter((c) =>
        c.filePath.endsWith(".extracted.txt")
      )
    ).toHaveLength(0);
  });

  it("fails loud on a zero-text extraction: tracked error, no file written", async () => {
    textExtractionMock.setOutputChunks([""]);
    const { auth, conversation } = await setupProjectConversation();

    const result = await extractTextHandler(
      { path: `conversation-${conversation.sId}/PO No. 08231192103468.pdf` },
      makeExtra(auth, conversation)
    );

    // The #173 failure mode was a silent success with a 0-byte
    // .extracted.txt — the model then answered with no document content.
    assert(result.isErr());
    expect(result.error.message).toMatch(/no text/i);
    expect(
      fileStorageMock.saveFileCalls.filter((c) =>
        c.filePath.endsWith(".extracted.txt")
      )
    ).toHaveLength(0);
  });

  it("fails loud when the extraction produces only whitespace", async () => {
    textExtractionMock.setOutputChunks(["\n\n", "  "]);
    const { auth, conversation } = await setupProjectConversation();

    const result = await extractTextHandler(
      { path: `conversation-${conversation.sId}/PO No. 08231192103468.pdf` },
      makeExtra(auth, conversation)
    );

    assert(result.isErr());
    expect(result.error.message).toMatch(/no text/i);
    expect(
      fileStorageMock.saveFileCalls.filter((c) =>
        c.filePath.endsWith(".extracted.txt")
      )
    ).toHaveLength(0);
  });
});
