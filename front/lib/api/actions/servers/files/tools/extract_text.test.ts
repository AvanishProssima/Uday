import { extractTextHandler } from "@app/lib/api/actions/servers/files/tools/extract_text";
import {
  makeExtra,
  setupProjectConversation,
} from "@app/tests/utils/conversation_test_factories";
import { fileStorageMock } from "@app/tests/utils/mocks/file_storage";
import assert from "assert";
import { Readable } from "stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Controls what the (mocked) TextExtraction stream emits, so tests can
// exercise the empty-result path without a Tika service. Hoisted because the
// vi.mock factory runs before module-level initializers.
const extraction = vi.hoisted(() => ({
  outputChunks: ["$pdfPage: 0\nSYNTHETIC FACTORY LIMITED"],
}));

vi.mock("@app/types/shared/text_extraction", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/types/shared/text_extraction")>();
  return {
    ...actual,
    TextExtraction: class {
      constructor(
        _url: string,
        _options: { enableOcr: boolean; logger: unknown }
      ) {}
      async fromStream(
        _fileStream: Readable,
        _contentType: string
      ): Promise<Readable> {
        return Readable.from(extraction.outputChunks);
      }
    },
  };
});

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

describe("extractTextHandler", () => {
  beforeEach(() => {
    fileStorageMock.reset();
    extraction.outputChunks = ["$pdfPage: 0\nSYNTHETIC FACTORY LIMITED"];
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

  it("fails loud on a zero-text extraction: tracked error, no file written", async () => {
    extraction.outputChunks = [""];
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
    extraction.outputChunks = ["\n\n", "  "];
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
