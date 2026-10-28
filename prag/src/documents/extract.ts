import { PDFParse } from "pdf-parse";

/**
 * PDF text extraction for document intake (ticket #346). Digital PDFs yield
 * their text layer; scanned PDFs (no text layer) are flagged needs_ocr and
 * handled by the OCR/vision strategy later (operator decision on spec #341).
 */

const MIN_TEXT_CHARS = 20;

export type PdfExtraction = {
  text: string | null;
  pageCount: number;
  needsOcr: boolean;
};

export class PdfExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfExtractError";
  }
}

export async function extractPdf(data: Buffer): Promise<PdfExtraction> {
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    const result = await parser.getText();
    const text = result.text.trim();
    // Fewer than MIN_TEXT_CHARS characters across the whole document means
    // the PDF has no usable text layer — it is a scan.
    const needsOcr = text.length < MIN_TEXT_CHARS;
    return {
      text: needsOcr ? null : text,
      pageCount: result.total,
      needsOcr,
    };
  } catch (err) {
    throw new PdfExtractError(
      `not a readable PDF: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    await parser.destroy();
  }
}
