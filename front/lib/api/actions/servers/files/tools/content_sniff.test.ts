import {
  guessContentTypeFromFileName,
  hasGenericContentTypeLabel,
  headLooksLikeText,
  readHeadBytes,
  resolveCatReadAction,
  resolveExtractionContentType,
  sniffContentTypeFromHead,
} from "@app/lib/api/actions/servers/files/tools/content_sniff";
import { UdayFileSystemError } from "@app/lib/api/file_system/types";
import { Err, Ok } from "@app/types/shared/result";
import assert from "assert";
import { Readable } from "stream";
import { describe, expect, it, vi } from "vitest";

// The main vitest config globally mocks text_extraction with an always-true
// eligibility predicate; these tests assert the real gate semantics, so load
// the real module either way.
vi.mock("@app/types/shared/text_extraction", async (importOriginal) => {
  return await importOriginal<
    typeof import("@app/types/shared/text_extraction")
  >();
});

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const PDF_MAGIC = Buffer.from("%PDF-1.7\n", "ascii");
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b, 0x08]);

describe("hasGenericContentTypeLabel", () => {
  it("treats octet-stream variants and empty as generic, everything else as a label", () => {
    expect(hasGenericContentTypeLabel("application/octet-stream")).toBe(true);
    // S3's stored default when a writer (Mountpoint) supplies no type —
    // live-proven on the PO page objects.
    expect(hasGenericContentTypeLabel("binary/octet-stream")).toBe(true);
    expect(hasGenericContentTypeLabel("")).toBe(true);
    expect(hasGenericContentTypeLabel("image/png")).toBe(false);
    expect(hasGenericContentTypeLabel("text/csv")).toBe(false);
  });

  it("treats a parameterized generic label as generic (MIME parameters carry no format)", () => {
    expect(
      hasGenericContentTypeLabel("application/octet-stream; charset=binary")
    ).toBe(true);
    expect(hasGenericContentTypeLabel("text/csv; charset=utf-8")).toBe(false);
  });
});

describe("sniffContentTypeFromHead", () => {
  it("identifies raster images by magic bytes", () => {
    expect(
      sniffContentTypeFromHead(Buffer.concat([PNG_MAGIC, Buffer.from("junk")]))
    ).toBe("image/png");
    expect(sniffContentTypeFromHead(JPEG_MAGIC)).toBe("image/jpeg");
    expect(sniffContentTypeFromHead(Buffer.from("GIF89a", "ascii"))).toBe(
      "image/gif"
    );
    expect(
      sniffContentTypeFromHead(Buffer.from("BM\x36\x00\x00\x00", "binary"))
    ).toBe("image/bmp");
  });

  it("identifies WebP via the RIFF second field", () => {
    const webp = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.from([0x10, 0x00, 0x00, 0x00]),
      Buffer.from("WEBPVP8 ", "ascii"),
    ]);
    expect(sniffContentTypeFromHead(webp)).toBe("image/webp");

    // RIFF container that is not WebP (e.g. WAV) must not match.
    const wave = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.from([0x10, 0x00, 0x00, 0x00]),
      Buffer.from("WAVEfmt ", "ascii"),
    ]);
    expect(sniffContentTypeFromHead(wave)).toBeNull();
  });

  it("identifies pdf, zip and gzip", () => {
    expect(sniffContentTypeFromHead(PDF_MAGIC)).toBe("application/pdf");
    expect(sniffContentTypeFromHead(ZIP_MAGIC)).toBe("application/zip");
    expect(
      sniffContentTypeFromHead(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    ).toBe("application/zip");
    expect(sniffContentTypeFromHead(GZIP_MAGIC)).toBe("application/gzip");
  });

  it("returns null for text, unknown bytes, short buffers and null heads", () => {
    expect(sniffContentTypeFromHead(Buffer.from("hello world", "utf8"))).toBe(
      null
    );
    expect(sniffContentTypeFromHead(Buffer.from([0x01, 0x02, 0x03]))).toBe(
      null
    );
    // PNG prefix truncated after 2 bytes must not match.
    expect(sniffContentTypeFromHead(PNG_MAGIC.subarray(0, 2))).toBeNull();
    expect(sniffContentTypeFromHead(null)).toBeNull();
  });
});

describe("guessContentTypeFromFileName", () => {
  it("maps extensions regardless of directories and case", () => {
    expect(guessContentTypeFromFileName("conversation-x/page_1.png")).toBe(
      "image/png"
    );
    expect(guessContentTypeFromFileName("REPORT.PDF")).toBe("application/pdf");
    expect(guessContentTypeFromFileName("conversation-x/scan.DOCX")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(guessContentTypeFromFileName("notes.csv")).toBe("text/csv");
  });

  it("returns null without a known extension", () => {
    expect(guessContentTypeFromFileName("no-extension")).toBeNull();
    expect(guessContentTypeFromFileName(".hidden")).toBeNull();
    expect(guessContentTypeFromFileName("file.unknownext")).toBeNull();
  });
});

describe("headLooksLikeText", () => {
  it("accepts text and empty heads, rejects NUL bytes and null", () => {
    expect(headLooksLikeText(Buffer.from("col1,col2\n1,2\n", "utf8"))).toBe(
      true
    );
    expect(headLooksLikeText(Buffer.alloc(0))).toBe(true);
    expect(headLooksLikeText(Buffer.from([0x68, 0x00, 0x69]))).toBe(false);
    expect(headLooksLikeText(null)).toBe(false);
  });
});

describe("readHeadBytes", () => {
  function makeFakeFs(
    content: Buffer | null,
    mode: "ok" | "err" = "ok"
  ): { fs: Parameters<typeof readHeadBytes>[0]; stream: Readable | null } {
    const stream =
      mode === "err"
        ? (() => {
            const s = new Readable();
            s._read = () => s.destroy(new Error("boom"));
            return s;
          })()
        : content === null
          ? null
          : Readable.from([content]);
    return {
      fs: {
        read: () =>
          Promise.resolve(
            mode === "err"
              ? new Err(
                  new UdayFileSystemError("internal", "simulated read failure")
                )
              : new Ok(stream)
          ),
      },
      stream,
    };
  }

  it("caps the head at 64 bytes and destroys the stream", async () => {
    const big = Buffer.concat([PNG_MAGIC, Buffer.alloc(200, 0x41)]);
    const { fs, stream } = makeFakeFs(big);
    const head = await readHeadBytes(fs, "conversation-x/page.png");
    expect(head).toHaveLength(64);
    assert(head);
    expect(head.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(stream?.destroyed).toBe(true);
  });

  it("returns the whole content when the file is smaller than the cap", async () => {
    const { fs } = makeFakeFs(Buffer.from("tiny", "utf8"));
    expect((await readHeadBytes(fs, "x.txt"))?.toString()).toBe("tiny");
  });

  it("survives read errors and missing files as null", async () => {
    const { fs: errFs } = makeFakeFs(Buffer.from("x"), "err");
    expect(await readHeadBytes(errFs, "x")).toBeNull();

    const { fs: missingFs } = makeFakeFs(null);
    expect(await readHeadBytes(missingFs, "x")).toBeNull();
  });
});

describe("resolveCatReadAction", () => {
  it("upgrades magic-identified images to vision blocks", () => {
    expect(
      resolveCatReadAction({
        head: Buffer.concat([PNG_MAGIC, Buffer.from("junk")]),
        fileName: "conversation-x/unknown",
      })
    ).toEqual({ kind: "vision-image", contentType: "image/png" });
    expect(
      resolveCatReadAction({ head: JPEG_MAGIC, fileName: "a.jpeg" })
    ).toEqual({ kind: "vision-image", contentType: "image/jpeg" });
  });

  it("keeps refusing magic-identified binaries, honestly typed", () => {
    expect(resolveCatReadAction({ head: PDF_MAGIC, fileName: "scan" })).toEqual(
      { kind: "binary", contentType: "application/pdf" }
    );
    // Magic wins over the extension: a zip named .docx stays a zip for cat.
    expect(
      resolveCatReadAction({
        head: ZIP_MAGIC,
        fileName: "report.docx",
      })
    ).toEqual({ kind: "binary", contentType: "application/zip" });
  });

  it("falls through to the text path on extension evidence", () => {
    expect(
      resolveCatReadAction({
        head: Buffer.from("col1,col2\n1,2\n", "utf8"),
        fileName: "conversation-x/table.csv",
      })
    ).toEqual({ kind: "text" });
    // Extension guess works even when the head could not be read.
    expect(resolveCatReadAction({ head: null, fileName: "notes.md" })).toEqual({
      kind: "text",
    });
  });

  it("falls through to the text path on the no-NUL heuristic", () => {
    expect(
      resolveCatReadAction({
        head: Buffer.from("plain notes without a known extension", "utf8"),
        fileName: "conversation-x/notes.xyz",
      })
    ).toEqual({ kind: "text" });
  });

  it("refuses byte garbage with no signal at all", () => {
    expect(
      resolveCatReadAction({
        head: Buffer.from([0x00, 0x01, 0x02, 0xfe, 0xff]),
        fileName: "conversation-x/data.bin",
      })
    ).toEqual({ kind: "binary", contentType: "application/octet-stream" });
  });
});

describe("resolveExtractionContentType", () => {
  it("recovers extraction-eligible types from magic bytes", () => {
    expect(
      resolveExtractionContentType({ head: PDF_MAGIC, fileName: "scan" })
    ).toBe("application/pdf");
    expect(
      resolveExtractionContentType({
        head: Buffer.concat([PNG_MAGIC, Buffer.from("junk")]),
        fileName: "page_1",
      })
    ).toBe("image/png");
    // Magic wins over the name: a real PNG named .txt is still a PNG.
    expect(
      resolveExtractionContentType({
        head: Buffer.concat([PNG_MAGIC, Buffer.from("junk")]),
        fileName: "page_1.txt",
      })
    ).toBe("image/png");
  });

  it("uses the extension to refine the zip family and textless cases", () => {
    expect(
      resolveExtractionContentType({
        head: ZIP_MAGIC,
        fileName: "report.docx",
      })
    ).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(
      resolveExtractionContentType({ head: null, fileName: "a.xlsx" })
    ).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });

  it("returns null when nothing identifies an extraction-eligible format", () => {
    expect(
      resolveExtractionContentType({
        head: ZIP_MAGIC,
        fileName: "archive",
      })
    ).toBeNull();
    expect(
      resolveExtractionContentType({
        head: Buffer.from("col1,col2", "utf8"),
        fileName: "table.csv",
      })
    ).toBeNull();
    expect(resolveExtractionContentType({ head: null, fileName: "x" })).toBe(
      null
    );
  });
});
