import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";

import { extractPdf, PdfExtractError } from "./extract.js";
import { isUniqueViolation } from "../actions/registry.js";
import { normalizeError } from "../shared/errors.js";
import { Ok, Err, type Result } from "../shared/result.js";
import type { StorageAdapter } from "../storage/adapter.js";

/**
 * Document intake (ticket #346): sha256 dedupe, content-addressed storage,
 * PDF text extraction with a scanned-PDF flag. The `doc_kind` values mirror
 * the documents CHECK constraint in migration 0001 — keep in sync.
 */

export const DOC_KINDS = ["po", "ma", "collected", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];

const DOCUMENT_ROW_SCHEMA = z.object({
  id: z.number(),
  doc_kind: z.enum(DOC_KINDS),
  po_number: z.string().nullable(),
  ma_number: z.string().nullable(),
  sha256: z.string().length(64),
  storage_key: z.string().min(1),
  original_filename: z.string().nullable(),
  mime_type: z.string().nullable(),
  page_count: z.number().nullable(),
  extracted_text: z.string().nullable(),
  needs_ocr: z.boolean(),
  source: z.enum(["upload", "email"]),
  created_at: z.date(),
  updated_at: z.date(),
});

export type DocumentRow = {
  id: number;
  docKind: DocKind;
  poNumber: string | null;
  maNumber: string | null;
  sha256: string;
  storageKey: string;
  originalFilename: string | null;
  mimeType: string | null;
  pageCount: number | null;
  extractedText: string | null;
  needsOcr: boolean;
  source: "upload" | "email";
  createdAt: Date;
  updatedAt: Date;
};

function mapRow(row: z.infer<typeof DOCUMENT_ROW_SCHEMA>): DocumentRow {
  return {
    id: row.id,
    docKind: row.doc_kind,
    poNumber: row.po_number,
    maNumber: row.ma_number,
    sha256: row.sha256,
    storageKey: row.storage_key,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    pageCount: row.page_count,
    extractedText: row.extracted_text,
    needsOcr: row.needs_ocr,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function parseDocumentRow(value: unknown): DocumentRow | null {
  const parsed = DOCUMENT_ROW_SCHEMA.safeParse(value);
  return parsed.success ? mapRow(parsed.data) : null;
}

export type IntakeErrorType = "validation" | "storage";

export type IntakeError = {
  type: IntakeErrorType;
  message: string;
};

export type IntakeInput = {
  data: Buffer;
  docKind: DocKind;
  poNumber?: string;
  maNumber?: string;
  originalFilename?: string;
  mimeType?: string;
};

export type IntakeOutcome = {
  document: DocumentRow;
  duplicate: boolean;
};

/** Header-safe: the stored filename rides the content-disposition header on
 * download, so non-printable characters and quote/backslash (which break the
 * RFC 6266 quoted-string) are replaced at intake. */
function sanitizeFilename(name: string): string {
  return name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
}

function isPdf(input: IntakeInput): boolean {
  return (
    input.mimeType === "application/pdf" ||
    (input.originalFilename?.toLowerCase().endsWith(".pdf") ?? false)
  );
}

function storageKeyFor(sha256: string, input: IntakeInput): string {
  return `documents/${sha256}${isPdf(input) ? ".pdf" : ".bin"}`;
}

async function fetchBySha(
  pool: Pool,
  sha256: string
): Promise<DocumentRow | null> {
  const res = await pool.query("SELECT * FROM documents WHERE sha256 = $1", [
    sha256,
  ]);
  return parseDocumentRow(res.rows[0]);
}

export async function ingestDocument(
  pool: Pool,
  storage: StorageAdapter,
  input: IntakeInput
): Promise<Result<IntakeOutcome, IntakeError>> {
  const sha256 = createHash("sha256").update(input.data).digest("hex");

  // Content-addressed dedupe: the same bytes never become a second row.
  const existing = await fetchBySha(pool, sha256);
  if (existing !== null) {
    return new Ok({ document: existing, duplicate: true });
  }

  let extraction: {
    text: string | null;
    pageCount: number | null;
    needsOcr: boolean;
  } = { text: null, pageCount: null, needsOcr: false };
  if (isPdf(input)) {
    try {
      extraction = await extractPdf(input.data);
    } catch (err) {
      if (err instanceof PdfExtractError) {
        return new Err({ type: "validation", message: err.message });
      }
      return new Err({
        type: "storage",
        message: `pdf extraction failed: ${normalizeError(err).message}`,
      });
    }
  }

  const storageKey = storageKeyFor(sha256, input);
  try {
    await storage.put(storageKey, input.data);
  } catch (err) {
    return new Err({
      type: "storage",
      message: `storage write failed: ${normalizeError(err).message}`,
    });
  }

  try {
    const res = await pool.query(
      `INSERT INTO documents
         (doc_kind, po_number, ma_number, sha256, storage_key,
          original_filename, mime_type, page_count, extracted_text,
          needs_ocr, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'upload')
       RETURNING *`,
      [
        input.docKind,
        input.poNumber ?? null,
        input.maNumber ?? null,
        sha256,
        storageKey,
        input.originalFilename === undefined
          ? null
          : sanitizeFilename(input.originalFilename),
        input.mimeType ?? null,
        extraction.pageCount,
        extraction.text,
        extraction.needsOcr,
      ]
    );
    const row = parseDocumentRow(res.rows[0]);
    if (row === null) {
      return new Err({
        type: "storage",
        message: "documents insert returned an unreadable row",
      });
    }
    return new Ok({ document: row, duplicate: false });
  } catch (err) {
    // Concurrent intake of identical bytes: the UNIQUE(sha256) backstop
    // resolves the race the same way the pre-insert check would have.
    if (isUniqueViolation(err)) {
      const winner = await fetchBySha(pool, sha256);
      if (winner !== null) {
        return new Ok({ document: winner, duplicate: true });
      }
    }
    return new Err({
      type: "storage",
      message: `documents insert failed: ${normalizeError(err).message}`,
    });
  }
}
