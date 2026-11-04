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
let cannedContent: string = "{}";

type ActionView = {
  id: number;
  actionType: string;
  rendering: {
    title: string;
    items: {
      label: string;
      oldValue?: string;
      newValue: string;
      quote?: string;
    }[];
  };
};

function llmCompletion(content: string): unknown {
  return { choices: [{ message: { role: "assistant", content } }] };
}

async function seedProject(
  poNumber: string
): Promise<{ projectId: number; lotIds: number[] }> {
  const consignee = await db.pool.query<{ id: number }>(
    "INSERT INTO consignees (name) VALUES ($1) RETURNING id",
    [`Consignee ${poNumber}`]
  );
  const agency = await db.pool.query<{ id: number }>(
    "INSERT INTO inspection_agencies (name) VALUES ($1) RETURNING id",
    [`Agency ${poNumber}`]
  );
  const project = await db.pool.query<{ id: number }>(
    `INSERT INTO projects
       (name, po_number, consignee_id, inspection_agency_id,
        machine_category_id, rmpu_type, start_date, po_end_date,
        total_value_paise, hsn_code)
     SELECT $1, $2, $3, $4, c.id, 1, '2026-11-01', '2027-05-31', 25_00_00_000, '8479'
     FROM machine_categories c WHERE c.name = 'Flat AC RMPU'
     RETURNING id`,
    [`Project ${poNumber}`, poNumber, consignee.rows[0]?.id, agency.rows[0]?.id]
  );
  const projectId = project.rows[0]?.id;
  if (projectId === undefined) {
    throw new Error("project seed failed");
  }
  const lots: number[] = [];
  for (const [seq, qty] of [
    [1, 10],
    [2, 90],
  ] as const) {
    const lot = await db.pool.query<{ id: number }>(
      `INSERT INTO lots (project_id, seq, quantity_rmpu, end_date)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [projectId, seq, qty, seq === 1 ? "2026-12-31" : null]
    );
    const lotId = lot.rows[0]?.id;
    if (lotId === undefined) {
      throw new Error("lot seed failed");
    }
    lots.push(lotId);
  }
  return { projectId, lotIds: lots };
}

async function uploadMa(poNumber: string, text: string): Promise<number> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(text, { x: 30, y: 260, size: 10, font, color: rgb(0, 0, 0) });
  const pdf = Buffer.from(await doc.save());
  const form = new FormData();
  form.append("docKind", "ma");
  form.append("poNumber", poNumber);
  form.append("file", pdf, {
    filename: "ma.pdf",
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
    throw new Error(`upload failed: ${res.statusCode}`);
  }
  return body.document.id;
}

async function amend(documentId: number): Promise<{
  status: number;
  body: { actions?: ActionView[]; error?: { type: string; message: string } };
}> {
  const res = await app.inject({
    method: "POST",
    url: "/api/projects/amend-from-ma",
    payload: { documentId },
  });
  return {
    status: res.statusCode,
    body: res.json() as {
      actions?: ActionView[];
      error?: { type: string; message: string };
    },
  };
}

async function approveAll(actions: ActionView[]): Promise<void> {
  for (const action of actions) {
    const res = await app.inject({
      method: "POST",
      url: `/api/actions/${String(action.id)}/approve`,
      payload: { decidedBy: "operator" },
    });
    expect(res.statusCode).toBe(200);
  }
}

async function serialsFor(
  projectId: number
): Promise<
  { srNo: number; field: string; oldValue: unknown; newValue: unknown }[]
> {
  const res = await db.pool.query<{
    sr_no: number;
    field: string;
    old_value: unknown;
    new_value: unknown;
  }>(
    `SELECT sr_no, field, old_value, new_value FROM changes
     WHERE project_id = $1 ORDER BY sr_no`,
    [projectId]
  );
  return res.rows.map((row) => ({
    srNo: row.sr_no,
    field: row.field,
    oldValue: row.old_value,
    newValue: row.new_value,
  }));
}

beforeAll(async () => {
  db = await createTestDb();
  llmServer = createServer((req, res) => {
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
  const storageRoot = await mkdtemp(join(tmpdir(), "prag-storage-"));
  app = buildApp(
    loadConfig({
      NODE_ENV: "test",
      LLM_BASE_URL: `http://127.0.0.1:${String(llmPort)}/v1`,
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

describe("amend-from-ma — the operator's MA lifecycle", () => {
  it("MA1: briefs the diff from DB state and re-plans lots via the edit script", async () => {
    const { projectId, lotIds } = await seedProject("PO-MA-001");
    cannedContent = JSON.stringify({
      maNumber: { value: "MA-1", quote: "Modification Advice No. MA-1" },
      amendedFields: [
        { field: "hsnCode", newValue: "8481", quote: "HSN revised to 8481" },
        {
          field: "poEndDate",
          newValue: "2027-06-30",
          quote: "completion extended to 30-06-2027",
        },
        {
          field: "totalValuePaise",
          newValue: 26_00_00_000,
          quote: "value revised to ₹2,60,00,000",
        },
      ],
      deliverySchedule: {
        phases: [
          { quantityRmpu: 10, endDate: "2026-12-31", quote: "10 by Dec 2026" },
          { quantityRmpu: 10, quote: "10 in phase 2" },
          { quantityRmpu: 80, quote: "80 in phase 3" },
        ],
        quote: "revised delivery schedule",
      },
    });
    const documentId = await uploadMa(
      "PO-MA-001",
      "Modification Advice No. MA-1 HSN revised to 8481"
    );
    const res = await amend(documentId);
    expect(res.status).toBe(201);
    const actions = res.body.actions ?? [];
    expect(actions.map((a) => a.actionType)).toEqual([
      "apply_field_changes",
      "update_lot",
      "create_lot",
    ]);

    // Briefing: old values from the DB, new values from the MA, quotes attached.
    const briefing = actions[0]?.rendering.items ?? [];
    expect(briefing.find((i) => i.label === "HSN code")?.oldValue).toBe("8479");
    expect(briefing.find((i) => i.label === "HSN code")?.newValue).toBe("8481");
    expect(briefing.find((i) => i.label === "HSN code")?.quote).toContain(
      "8481"
    );
    expect(briefing.find((i) => i.label === "PO end date")?.oldValue).toBe(
      "2027-05-31"
    );

    await approveAll(actions);

    const serials = await serialsFor(projectId);
    expect(serials.map((s) => [s.srNo, s.field])).toEqual([
      [1, "hsnCode"],
      [2, "poEndDate"],
      [3, "totalValuePaise"],
      [4, "quantityRmpu"],
      [5, "lotCreated"],
    ]);
    expect(serials[3]?.oldValue).toBe(90);
    expect(serials[3]?.newValue).toBe(10);
    void lotIds;

    // MA2 on the SAME project: three more changes, with ONE REJECTION
    // between extraction and approval — the serials must continue densely
    // and the rejection must consume no number.
    cannedContent = JSON.stringify({
      maNumber: { value: "MA-2", quote: "Modification Advice No. MA-2" },
      amendedFields: [
        { field: "gstRate", newValue: 12, quote: "GST revised to 12%" },
        { field: "hsnCode", newValue: "8504", quote: "HSN 8504" },
        {
          field: "description",
          newValue: "Revised supply description",
          quote: "description revised",
        },
      ],
    });
    const ma2DocumentId = await uploadMa(
      "PO-MA-001",
      "Modification Advice No. MA-2 GST revised to 12%"
    );
    const firstMa2 = await amend(ma2DocumentId);
    expect(firstMa2.status).toBe(201);
    const doomed = (firstMa2.body.actions ?? [])[0];
    await app.inject({
      method: "POST",
      url: `/api/actions/${String(doomed?.id)}/reject`,
      payload: { decidedBy: "operator" },
    });
    const secondMa2 = await amend(ma2DocumentId);
    expect(secondMa2.status).toBe(201);
    const secondMa2Actions = secondMa2.body.actions ?? [];
    expect(secondMa2Actions[0]?.id).not.toBe(doomed?.id);
    await approveAll(secondMa2Actions);

    // MA1 → serials 1..5; MA2 → 6..8 — dense, rejection consumed nothing.
    // (The ticket's "1..6" figure predates counting the re-plan's ledger
    // rows — every applied change serializes, including lot edits/creates.)
    const allSerials = await serialsFor(projectId);
    expect(allSerials.map((sr) => sr.srNo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(allSerials[5]?.field).toBe("gstRate");
    expect(allSerials[5]?.newValue).toBe(12);
  });

  it("clears a lot date the revised schedule omits", async () => {
    const { projectId } = await seedProject("PO-MA-005");
    cannedContent = JSON.stringify({
      maNumber: { value: "MA-1", quote: "Modification Advice No. MA-1" },
      amendedFields: [],
      deliverySchedule: {
        phases: [
          // No endDate: the planner emits an explicit clear for the dated lot.
          { quantityRmpu: 10, quote: "10 in phase 1" },
          { quantityRmpu: 90, quote: "90 in phase 2" },
        ],
        quote: "revised schedule",
      },
    });
    const documentId = await uploadMa(
      "PO-MA-005",
      "Modification Advice No. MA-1 revised schedule"
    );
    const res = await amend(documentId);
    expect(res.status).toBe(201);
    const updateAction = (res.body.actions ?? []).find(
      (a) => a.actionType === "update_lot"
    );
    const clearedItem = updateAction?.rendering.items.find(
      (i) => i.label === "End date"
    );
    expect(clearedItem?.oldValue).toBe("2026-12-31");
    expect(clearedItem?.newValue).toBe("—");
    await approveAll(res.body.actions ?? []);
    const rows = await db.pool.query<{ end_date: string | null }>(
      `SELECT l.end_date FROM lots l JOIN projects p ON p.id = l.project_id
       WHERE p.po_number = 'PO-MA-005' AND l.seq = 1`
    );
    expect(rows.rows[0]?.end_date).toBeNull();
    const serials = await serialsFor(projectId);
    expect(serials[0]?.field).toBe("endDate");
    expect(serials[0]?.oldValue).toBe("2026-12-31");
    expect(serials[0]?.newValue).toBeNull();
  });

  it("cancels lots the MA reduces away", async () => {
    const { projectId, lotIds } = await seedProject("PO-MA-003");
    cannedContent = JSON.stringify({
      maNumber: { value: "MA-1", quote: "Modification Advice No. MA-1" },
      amendedFields: [],
      deliverySchedule: {
        phases: [
          {
            quantityRmpu: 100,
            endDate: "2027-03-31",
            quote: "entire 100 by Mar 2027",
          },
        ],
        quote: "consolidated delivery",
      },
    });
    const documentId = await uploadMa(
      "PO-MA-003",
      "Modification Advice No. MA-1 consolidated delivery"
    );
    const res = await amend(documentId);
    expect(res.status).toBe(201);
    const actions = res.body.actions ?? [];
    expect(actions.map((a) => a.actionType)).toEqual([
      "update_lot",
      "update_lot",
    ]);
    await approveAll(actions);
    const lots = await db.pool.query<{
      id: number;
      status: string;
      quantity_rmpu: number;
    }>(
      "SELECT id, status, quantity_rmpu FROM lots WHERE project_id = $1 ORDER BY seq",
      [projectId]
    );
    expect(lots.rows.map((r) => [r.quantity_rmpu, r.status])).toEqual([
      [100, "planned"],
      [90, "cancelled"],
    ]);
    void lotIds;
  });

  it("answers 404 when the MA references an unknown PO", async () => {
    cannedContent = "{}";
    const documentId = await uploadMa(
      "PO-DOES-NOT-EXIST",
      "MA for an unknown PO"
    );
    const res = await amend(documentId);
    expect(res.status).toBe(404);
    expect(res.body.error?.message).toContain("upload the PO first");
  });

  it("rejects MA documents without a PO reference", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([500, 300]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText("MA without poNumber", {
      x: 30,
      y: 260,
      size: 10,
      font,
      color: rgb(0, 0, 0),
    });
    const pdf = Buffer.from(await doc.save());
    const form = new FormData();
    form.append("docKind", "ma");
    form.append("file", pdf, {
      filename: "ma.pdf",
      contentType: "application/pdf",
    });
    const up = await app.inject({
      method: "POST",
      url: "/api/documents",
      payload: form,
      headers: form.getHeaders(),
    });
    const documentId = (up.json() as { document?: { id: number } }).document
      ?.id;
    const res = await amend(documentId as number);
    expect(res.status).toBe(400);
    expect(res.body.error?.message).toContain("no PO reference");
  });

  it("emits no proposals for an MA that changes nothing trackable", async () => {
    const { projectId } = await seedProject("PO-MA-004");
    void projectId;
    cannedContent = JSON.stringify({
      maNumber: { value: "MA-9", quote: "Modification Advice No. MA-9" },
      amendedFields: [],
    });
    const documentId = await uploadMa(
      "PO-MA-004",
      "Modification Advice No. MA-9 — administrative only"
    );
    const res = await amend(documentId);
    expect(res.status).toBe(400);
    expect(res.body.error?.message).toContain("changes nothing");
  });
});
