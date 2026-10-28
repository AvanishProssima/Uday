import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import FormData from "form-data";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { buildApp } from "../../src/http/app.js";
import { loadConfig } from "../../src/config.js";
import { LocalDiskStorage } from "../../src/storage/local_disk.js";
import { createTestDb, type TestDb } from "../support/db.js";

let db: TestDb;
let app: FastifyInstance;
let storageRoot: string;

beforeAll(async () => {
  db = await createTestDb();
  storageRoot = await mkdtemp(join(tmpdir(), "prag-storage-"));
  app = buildApp(loadConfig({ NODE_ENV: "test" }), {
    pool: db.pool,
    storage: new LocalDiskStorage(storageRoot),
  });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

async function digitalPdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([500, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(text, {
    x: 50,
    y: 250,
    size: 12,
    font,
    color: rgb(0, 0, 0),
  });
  return Buffer.from(await doc.save());
}

/** A PDF with no text layer — the scanned-document fixture. */
async function scannedPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([500, 300]);
  return Buffer.from(await doc.save());
}

type UploadResult = {
  status: number;
  body: {
    document?: {
      id: number;
      docKind: string;
      pageCount: number | null;
      extractedText: string | null;
      needsOcr: boolean;
      sha256: string;
      storageKey: string;
      originalFilename: string | null;
    };
    duplicate?: boolean;
    error?: { type: string; message: string };
  };
};

async function upload(
  data: Buffer,
  fields: Record<string, string>,
  filename = "document.pdf"
): Promise<UploadResult> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }
  form.append("file", data, { filename, contentType: "application/pdf" });
  const res = await app.inject({
    method: "POST",
    url: "/api/documents",
    payload: form,
    headers: form.getHeaders(),
  });
  return { status: res.statusCode, body: res.json() as UploadResult["body"] };
}

describe("document intake", () => {
  it("stores a digital PDF with extracted text", async () => {
    const pdf = await digitalPdf(
      "Purchase Order RMPU PO-2026-123 Consignee Railway Board"
    );
    const res = await upload(pdf, { docKind: "po", poNumber: "PO-2026-123" });
    expect(res.status).toBe(201);
    const doc = res.body.document;
    expect(doc?.docKind).toBe("po");
    expect(doc?.needsOcr).toBe(false);
    expect(doc?.pageCount).toBe(1);
    expect(doc?.extractedText).toContain("Purchase Order RMPU");
    expect(res.body.duplicate).toBe(false);

    // The bytes live in storage under the content-addressed key.
    const stored = await readFile(join(storageRoot, doc?.storageKey ?? ""));
    expect(stored.equals(pdf)).toBe(true);
  });

  it("flags a scanned PDF (no text layer) as needing OCR", async () => {
    const pdf = await scannedPdf();
    const res = await upload(pdf, { docKind: "ma", maNumber: "MA-1" });
    expect(res.status).toBe(201);
    expect(res.body.document?.needsOcr).toBe(true);
    expect(res.body.document?.extractedText).toBeNull();
  });

  it("deduplicates identical bytes to a single documents row", async () => {
    const pdf = await digitalPdf("Unique Bytes Dedupe Check PO-2026-999");
    const first = await upload(pdf, { docKind: "po" });
    const second = await upload(pdf, { docKind: "other" });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.document?.id).toBe(first.body.document?.id);
    expect(second.body.duplicate).toBe(true);
    const count = await db.pool.query<{ count: string }>(
      "SELECT count(*) AS count FROM documents WHERE sha256 = $1",
      [first.body.document?.sha256]
    );
    expect(Number(count.rows[0]?.count)).toBe(1);
  });

  it("rejects corrupt PDFs with a validation error", async () => {
    const res = await upload(Buffer.from("definitely not a pdf"), {
      docKind: "po",
    });
    expect(res.status).toBe(400);
    expect(res.body.error?.type).toBe("validation");
    expect(res.body.error?.message).toContain("not a readable PDF");
  });

  it("rejects an unknown docKind", async () => {
    const pdf = await digitalPdf("Kind Check");
    const res = await upload(pdf, { docKind: "template" });
    expect(res.status).toBe(400);
    expect(res.body.error?.message).toContain("docKind");
  });

  it("sanitizes hostile filenames for the download header", async () => {
    const pdf = await digitalPdf("Hostile Filename Check");
    const form = new FormData();
    form.append("docKind", "other");
    form.append("file", pdf, {
      filename: 'evil"\r\nquote.html',
      contentType: "application/pdf",
    });
    const res = await app.inject({
      method: "POST",
      url: "/api/documents",
      payload: form,
      headers: form.getHeaders(),
    });
    expect(res.statusCode).toBe(201);
    const doc = (res.json() as UploadResult["body"]).document;
    expect(doc?.originalFilename).not.toContain('"');
    expect(doc?.originalFilename).not.toContain("\r");
    const file = await app.inject({
      method: "GET",
      path: `/api/documents/${String(doc?.id)}/file`,
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-disposition"]).not.toContain('"\r');
  });

  it("rejects uploads over the size cap", async () => {
    const big = Buffer.alloc(11 * 1024 * 1024, 0x41);
    const form = new FormData();
    form.append("docKind", "other");
    form.append("file", big, { filename: "big.bin" });
    const res = await app.inject({
      method: "POST",
      url: "/api/documents",
      payload: form,
      headers: form.getHeaders(),
    });
    expect(res.statusCode).toBe(400);
  });

  it("serves metadata and the stored file back", async () => {
    const pdf = await digitalPdf("Download Round Trip PO-2026-777");
    const up = await upload(pdf, { docKind: "other" });
    const meta = await app.inject({
      method: "GET",
      path: `/api/documents/${String(up.body.document?.id)}`,
    });
    expect(meta.statusCode).toBe(200);
    const metaBody = meta.json() as UploadResult["body"];
    expect(metaBody.document?.sha256).toBe(up.body.document?.sha256);

    const file = await app.inject({
      method: "GET",
      path: `/api/documents/${String(up.body.document?.id)}/file`,
    });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.equals(pdf)).toBe(true);

    const missing = await app.inject({
      method: "GET",
      path: "/api/documents/999999",
    });
    expect(missing.statusCode).toBe(404);
  });
});
