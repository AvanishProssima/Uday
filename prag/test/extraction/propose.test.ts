import { createServer, type Server } from "node:http";
import { mkdtemp } from "node:fs/promises";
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
let llmServer: Server;
let llmBaseUrl: string;
let cannedContent: string = "{}";

type ActionView = {
  id: number;
  actionType: string;
  status: string;
  payload: {
    poNumber?: string;
    consignee?: {
      mode: string;
      masterRowId?: number;
      pendingActionId?: number;
    };
    inspectionAgency?: {
      mode: string;
      masterRowId?: number;
      pendingActionId?: number;
    };
    machineCategory?: {
      mode: string;
      masterRowId?: number;
      pendingActionId?: number;
    };
    initialLots?: { quantityRmpu: number }[];
    name?: string;
  };
  rendering: { title: string };
};

function llmCompletion(content: string): unknown {
  return { choices: [{ message: { role: "assistant", content } }] };
}

const CANNED_EXTRACTION = {
  name: {
    value: "Supply of Flat AC RMPUs 2026-27",
    quote: "Supply of Flat AC RMPUs 2026-27",
  },
  poNumber: {
    value: "PO-2026-IR-0451",
    quote: "Letter of Acceptance No. PO-2026-IR-0451",
  },
  consignee: {
    value: "Railway Board",
    quote: "Consignee: Railway Board, New Delhi",
  },
  inspectionAgency: { value: "RITES", quote: "Inspection by RITES Ltd." },
  machineCategory: {
    value: "Flat AC RMPU",
    quote: "Flat AC RMPU per RDSO spec",
  },
  rmpuType: { value: 1, quote: "Type 1 (2 RMPUs per set)" },
  poEndDate: { value: "2027-05-31", quote: "completion by 31-05-2027" },
  totalValuePaise: { value: 25_00_00_000, quote: "Total value ₹2,50,00,000" },
  gstRate: { value: 18, quote: "GST @18%" },
  hsnCode: { value: "8479", quote: "HSN 8479" },
  description: { value: "Supply of RMPUs", quote: "supply of the following" },
  totalQuantityRmpu: { value: 100, quote: "100 RMPUs" },
  deliveryPhases: [
    { quantityRmpu: 10, endDate: "2026-12-31", quote: "10 by Dec 2026" },
    { quantityRmpu: 90, quote: "balance 90 thereafter" },
  ],
};

beforeAll(async () => {
  db = await createTestDb();
  llmServer = createServer((req, res) => {
    // Drain the request body, or `end` never fires and the fetch hangs.
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(llmCompletion(cannedContent)));
    });
  });
  await new Promise<void>((resolve) => {
    llmServer.listen(0, "127.0.0.1", () => resolve());
  });
  const llmAddr = llmServer.address();
  const llmPort =
    typeof llmAddr === "object" && llmAddr !== null ? llmAddr.port : 0;
  llmBaseUrl = `http://127.0.0.1:${String(llmPort)}/v1`;
  const storageRoot = await mkdtemp(join(tmpdir(), "prag-storage-"));
  app = buildApp(
    loadConfig({
      NODE_ENV: "test",
      LLM_BASE_URL: llmBaseUrl,
      LLM_API_KEY: "test-key",
      LLM_MODEL: "test-model",
    }),
    { pool: db.pool, storage: new LocalDiskStorage(storageRoot) }
  );
});

afterAll(async () => {
  await app.close();
  await db.close();
  await new Promise<void>((resolve, reject) => {
    llmServer.close((err) => (err === undefined ? resolve() : reject(err)));
  });
});

async function digitalPdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(text, { x: 30, y: 260, size: 10, font, color: rgb(0, 0, 0) });
  return Buffer.from(await doc.save());
}

async function uploadPo(pdf: Buffer, docKind: "po" | "other"): Promise<number> {
  const form = new FormData();
  form.append("docKind", docKind);
  form.append("file", pdf, {
    filename: "po.pdf",
    contentType: "application/pdf",
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/documents",
    payload: form,
    headers: form.getHeaders(),
  });
  const body = res.json() as { document?: { id: number } };
  if (body.document === undefined) {
    throw new Error(`upload failed: ${res.statusCode} ${res.body}`);
  }
  return body.document.id;
}

function propose(
  documentId: number,
  startDate = "2026-11-01"
): Promise<{
  status: number;
  body: { actions?: ActionView[]; error?: { type: string; message: string } };
}> {
  return app
    .inject({
      method: "POST",
      url: "/api/projects/propose-from-po",
      payload: { documentId, startDate },
    })
    .then((res) => ({
      status: res.statusCode,
      body: res.json() as {
        actions?: ActionView[];
        error?: { type: string; message: string };
      },
    }));
}

async function seedMaster(table: string, name: string): Promise<number> {
  const res = await db.pool.query<{ id: number }>(
    `INSERT INTO ${table} (name) VALUES ($1) RETURNING id`,
    [name]
  );
  const row = res.rows[0];
  if (row === undefined) {
    throw new Error("master seed failed");
  }
  return row.id;
}

describe("propose-from-po", () => {
  it("turns an uploaded PO into ordered pending actions", async () => {
    await seedMaster("consignees", "Railway Board");
    await seedMaster("inspection_agencies", "TCE");
    cannedContent = JSON.stringify(CANNED_EXTRACTION);

    const pdf = await digitalPdf(
      "Letter of Acceptance No. PO-2026-IR-0451 Consignee Railway Board 100 RMPUs"
    );
    const documentId = await uploadPo(pdf, "po");
    const res = await propose(documentId);
    expect(res.status).toBe(201);

    const actions = res.body.actions ?? [];
    // Master-value creations first (only RITES is new), project last.
    expect(actions.map((a) => a.actionType)).toEqual([
      "create_master_value",
      "create_project",
    ]);
    expect(actions[0]?.payload.name).toBe("RITES");
    const project = actions[1];
    expect(project?.payload.poNumber).toBe("PO-2026-IR-0451");
    // Consignee matched the seeded master row; category matched the seed.
    expect(project?.payload.consignee?.mode).toBe("existing");
    expect(project?.payload.machineCategory?.mode).toBe("existing");
    // Agency was proposed new and the project references its action.
    expect(project?.payload.inspectionAgency?.mode).toBe("new");
    expect(project?.payload.inspectionAgency?.pendingActionId).toBe(
      actions[0]?.id
    );
    expect(
      project?.payload.initialLots?.map((lot) => lot.quantityRmpu)
    ).toEqual([10, 90]);
  });

  it("replays the same proposals when re-run on the same document", async () => {
    await seedMaster("consignees", "Dedup Railway");
    cannedContent = JSON.stringify(CANNED_EXTRACTION);
    const pdf = await digitalPdf("Dedup run PO-2026-IR-0451 100 RMPUs");
    const documentId = await uploadPo(pdf, "po");
    const first = await propose(documentId);
    const second = await propose(documentId);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstIds = (first.body.actions ?? []).map((a) => a.id);
    const secondIds = (second.body.actions ?? []).map((a) => a.id);
    expect(secondIds).toEqual(firstIds);
  });

  it("starts a fresh attempt after a rejection instead of replaying dead rows", async () => {
    await seedMaster("consignees", "Fresh Attempt Railway");
    cannedContent = JSON.stringify(CANNED_EXTRACTION);
    const pdf = await digitalPdf("Fresh attempt PO-2026-IR-0451 100 RMPUs");
    const documentId = await uploadPo(pdf, "po");
    const first = await propose(documentId);
    const firstActions = first.body.actions ?? [];
    const master = firstActions.find(
      (a) => a.actionType === "create_master_value"
    );
    if (master === undefined) {
      throw new Error("no master action proposed");
    }
    await app.inject({
      method: "POST",
      url: `/api/actions/${String(master.id)}/reject`,
      payload: { decidedBy: "operator" },
    });

    const second = await propose(documentId);
    expect(second.status).toBe(201);
    const secondActions = second.body.actions ?? [];
    const secondMaster = secondActions.find(
      (a) => a.actionType === "create_master_value"
    );
    const project = secondActions.find(
      (a) => a.actionType === "create_project"
    );
    expect(secondMaster?.id).not.toBe(master.id);
    // The fresh project references the FRESH master action, never the dead one.
    expect(project?.payload.inspectionAgency?.pendingActionId).toBe(
      secondMaster?.id
    );
  });

  it("emits no proposals when the LLM output is unparseable", async () => {
    await seedMaster("consignees", "Malformed Railway");
    cannedContent = "I could not extract anything structured, sorry.";
    const pdf = await digitalPdf("Malformed output check 100 RMPUs");
    const documentId = await uploadPo(pdf, "po");
    const res = await propose(documentId);
    expect(res.status).toBe(502);
    expect(res.body.error?.message).toContain("not JSON");
    const pending = await db.pool.query<{ count: string }>(
      "SELECT count(*) AS count FROM pending_actions WHERE idempotency_key LIKE $1",
      [`po-doc-${String(documentId)}%`]
    );
    expect(Number(pending.rows[0]?.count)).toBe(0);
  });

  it("approves the chain end-to-end into a live project", async () => {
    await seedMaster("consignees", "Approval Railway");
    cannedContent = JSON.stringify(CANNED_EXTRACTION);
    const pdf = await digitalPdf("Approval E2E PO-2026-IR-0451 100 RMPUs");
    const documentId = await uploadPo(pdf, "po");
    const res = await propose(documentId);
    const actions = res.body.actions ?? [];
    for (const action of actions) {
      const approve = await app.inject({
        method: "POST",
        url: `/api/actions/${String(action.id)}/approve`,
        payload: { decidedBy: "operator" },
      });
      expect(approve.statusCode).toBe(200);
    }
    const lots = await db.pool.query<{ quantity_rmpu: number }>(
      `SELECT l.quantity_rmpu FROM lots l
       JOIN projects p ON p.id = l.project_id
       WHERE p.po_number = 'PO-2026-IR-0451' ORDER BY l.seq`
    );
    expect(lots.rows.map((r) => r.quantity_rmpu)).toEqual([10, 90]);
  });

  it("rejects scanned documents until OCR exists", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([500, 300]);
    const pdf = Buffer.from(await doc.save());
    const documentId = await uploadPo(pdf, "po");
    const res = await propose(documentId);
    expect(res.status).toBe(400);
    expect(res.body.error?.message).toContain("no text layer");
  });

  it("rejects documents not marked as PO", async () => {
    const pdf = await digitalPdf("Not a PO document");
    const documentId = await uploadPo(pdf, "other");
    const res = await propose(documentId);
    expect(res.status).toBe(400);
    expect(res.body.error?.message).toContain("doc_kind=other");
  });

  it("surfaces a conservation violation from the planner", async () => {
    cannedContent = JSON.stringify({
      ...CANNED_EXTRACTION,
      totalQuantityRmpu: { value: 100, quote: "100 RMPUs" },
      deliveryPhases: [{ quantityRmpu: 90, quote: "90 total" }],
    });
    const pdf = await digitalPdf("Conservation check 100 RMPUs");
    const documentId = await uploadPo(pdf, "po");
    const res = await propose(documentId);
    expect(res.status).toBe(400);
    expect(res.body.error?.message).toContain("lot planner");
  });

  it("answers 503 when the LLM is not configured", async () => {
    const storageRoot = await mkdtemp(join(tmpdir(), "prag-storage-"));
    const bareApp = buildApp(loadConfig({ NODE_ENV: "test" }), {
      pool: db.pool,
      storage: new LocalDiskStorage(storageRoot),
    });
    const pdf = await digitalPdf("Unconfigured LLM check");
    const form = new FormData();
    form.append("docKind", "po");
    form.append("file", pdf, {
      filename: "po.pdf",
      contentType: "application/pdf",
    });
    const up = await bareApp.inject({
      method: "POST",
      url: "/api/documents",
      payload: form,
      headers: form.getHeaders(),
    });
    const documentId = (up.json() as { document?: { id: number } }).document
      ?.id;
    const res = await bareApp.inject({
      method: "POST",
      url: "/api/projects/propose-from-po",
      payload: { documentId, startDate: "2026-11-01" },
    });
    expect(res.statusCode).toBe(503);
    await bareApp.close();
  });
});
