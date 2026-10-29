import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { buildApp } from "../../src/http/app.js";
import { loadConfig } from "../../src/config.js";
import { createTestDb, type TestDb } from "../support/db.js";

let db: TestDb;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb();
  app = buildApp(loadConfig({ NODE_ENV: "test" }), { pool: db.pool });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

type PostResult = {
  status: number;
  body: Record<string, unknown>;
};

async function post(path: string, payload?: object): Promise<PostResult> {
  const res = await app.inject({ method: "POST", path, payload });
  return {
    status: res.statusCode,
    body: res.json() as Record<string, unknown>,
  };
}

type ActionView = {
  id: number;
  status: string;
  projectId: number | null;
  applyError: string | null;
  appliedAt: string | null;
  result: { projectId?: number; lotId?: number; masterRowId?: number } | null;
  decidedBy: string | null;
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

function actionOf(body: Record<string, unknown>): ActionView {
  return body["action"] as ActionView;
}

async function propose(
  actionType: string,
  payload: object,
  idempotencyKey?: string
): Promise<ActionView> {
  const res = await post("/api/actions", {
    actionType,
    payload,
    proposedBy: "test-agent",
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return actionOf(res.body);
}

async function approve(id: number): Promise<PostResult> {
  return post(`/api/actions/${id}/approve`, { decidedBy: "operator" });
}

async function reject(id: number): Promise<PostResult> {
  return post(`/api/actions/${id}/reject`, { decidedBy: "operator" });
}

async function seedConsignee(name: string): Promise<number> {
  const res = await db.pool.query<{ id: number }>(
    "INSERT INTO consignees (name) VALUES ($1) RETURNING id",
    [name]
  );
  const row = res.rows[0];
  if (row === undefined) {
    throw new Error("consignee seed failed");
  }
  return row.id;
}

async function seedCategory(): Promise<number> {
  const res = await db.pool.query<{ id: number }>(
    "SELECT id FROM machine_categories WHERE name = 'Flat AC RMPU'"
  );
  const row = res.rows[0];
  if (row === undefined) {
    throw new Error("category seed missing");
  }
  return row.id;
}

async function seedMaDocument(poNumber: string): Promise<number> {
  const res = await db.pool.query<{ id: number }>(
    `INSERT INTO documents (doc_kind, po_number, ma_number, sha256, storage_key)
     VALUES ('ma', $1, 'MA-1', $2, 's3://test/ma') RETURNING id`,
    [poNumber, `sha-${poNumber}-ma1`]
  );
  const row = res.rows[0];
  if (row === undefined) {
    throw new Error("ma document seed failed");
  }
  return row.id;
}

async function serialsFor(projectId: number): Promise<
  {
    srNo: number;
    field: string;
    oldValue: unknown;
    newValue: unknown;
    lotId: number | null;
    quote: string | null;
  }[]
> {
  const res = await db.pool.query<{
    sr_no: number;
    field: string;
    old_value: unknown;
    new_value: unknown;
    lot_id: number | null;
    quote: string | null;
  }>(
    `SELECT sr_no, field, old_value, new_value, lot_id, quote
     FROM changes WHERE project_id = $1 ORDER BY sr_no`,
    [projectId]
  );
  return res.rows.map((row) => ({
    srNo: row.sr_no,
    field: row.field,
    oldValue: row.old_value,
    newValue: row.new_value,
    lotId: row.lot_id,
    quote: row.quote,
  }));
}

function createProjectPayload(overrides: {
  consigneeId: number;
  categoryId: number;
  agencyRef: object;
  poNumber: string;
  initialLots?: object[];
}): object {
  return {
    name: `Project ${overrides.poNumber}`,
    poNumber: overrides.poNumber,
    consignee: { mode: "existing", masterRowId: overrides.consigneeId },
    inspectionAgency: overrides.agencyRef,
    machineCategory: { mode: "existing", masterRowId: overrides.categoryId },
    rmpuType: 1,
    startDate: "2026-11-01",
    poEndDate: "2027-05-31",
    totalValuePaise: 25_00_00_000,
    description: "Supply of RMPUs",
    initialLots: overrides.initialLots ?? [{ quantityRmpu: 100 }],
  };
}

describe("the governed write path", () => {
  it("creates a project end-to-end through approved actions", async () => {
    const consigneeId = await seedConsignee("Railway Board");
    const categoryId = await seedCategory();

    const agency = await propose("create_master_value", {
      kind: "inspection_agency",
      name: "RITES",
    });
    expect(agency.status).toBe("pending");

    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "new", pendingActionId: agency.id },
        poNumber: "PO-2026-001",
        initialLots: [{ quantityRmpu: 40 }, { quantityRmpu: 60 }],
      })
    );

    const approvedAgency = await approve(agency.id);
    expect(approvedAgency.status).toBe(200);
    expect(actionOf(approvedAgency.body).status).toBe("applied");
    expect(actionOf(approvedAgency.body).result?.masterRowId).toBeGreaterThan(
      0
    );

    const approvedProject = await approve(project.id);
    expect(approvedProject.status).toBe(200);
    const view = actionOf(approvedProject.body);
    expect(view.status).toBe("applied");
    expect(view.appliedAt).not.toBeNull();
    expect(view.decidedBy).toBe("operator");
    const projectId = view.result?.projectId;
    if (projectId === undefined) {
      throw new Error("project id missing from result");
    }
    expect(projectId).toBeGreaterThan(0);

    const row = await db.pool.query<Record<string, unknown>>(
      "SELECT * FROM projects WHERE id = $1",
      [projectId]
    );
    const projectRow = row.rows[0];
    expect(projectRow?.["po_number"]).toBe("PO-2026-001");
    expect(projectRow?.["consignee_id"]).toBe(consigneeId);
    expect(projectRow?.["rmpu_type"]).toBe(1);
    expect(Number(projectRow?.["total_value_paise"])).toBe(25_00_00_000);

    const lots = await db.pool.query<{ seq: number; quantity_rmpu: number }>(
      "SELECT seq, quantity_rmpu FROM lots WHERE project_id = $1 ORDER BY seq",
      [projectId]
    );
    expect(lots.rows.map((l) => [l.seq, l.quantity_rmpu])).toEqual([
      [1, 40],
      [2, 60],
    ]);

    // Initial PO state is not an amendment: no ledger rows, no serials.
    expect(await serialsFor(projectId)).toEqual([]);
  });

  it("fails a project action whose master-value dependency is not applied", async () => {
    const consigneeId = await seedConsignee("Northern Railway");
    const categoryId = await seedCategory();

    const agency = await propose("create_master_value", {
      kind: "inspection_agency",
      name: "DCW",
    });
    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "new", pendingActionId: agency.id },
        poNumber: "PO-2026-002",
      })
    );

    // Approving the project FIRST must fail with a dependency error. The
    // error response carries the cause; the action's terminal state is in DB.
    const outOfOrder = await approve(project.id);
    expect(outOfOrder.status).toBe(409);
    expect(
      (outOfOrder.body["error"] as { type: string; message: string }).type
    ).toBe("apply_failed");
    expect((outOfOrder.body["error"] as { message: string }).message).toContain(
      "not applied yet"
    );
    const failedRow = await app.inject({
      method: "GET",
      path: `/api/actions/${project.id}`,
    });
    const failedAction = failedRow.json() as { action: ActionView };
    expect(failedAction.action.status).toBe("failed");
    expect(failedAction.action.applyError).toContain("not applied yet");

    // The dependency still approves cleanly afterwards; the failed project
    // action is terminal (the operator re-proposes it).
    const approvedAgency = await approve(agency.id);
    expect(approvedAgency.status).toBe(200);
  });

  it("replays idempotent proposals instead of duplicating them", async () => {
    const first = await post("/api/actions", {
      actionType: "create_master_value",
      payload: { kind: "consignee", name: "ICF Chennai" },
      proposedBy: "test-agent",
      idempotencyKey: "idem-consignee-icf",
    });
    const second = await post("/api/actions", {
      actionType: "create_master_value",
      payload: { kind: "consignee", name: "ICF Chennai" },
      proposedBy: "test-agent",
      idempotencyKey: "idem-consignee-icf",
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(actionOf(second.body).id).toBe(actionOf(first.body).id);
  });

  it("rejects proposals without touching the database", async () => {
    const action = await propose("create_master_value", {
      kind: "machine_category",
      name: "Vintage AC RMPU",
    });
    const res = await reject(action.id);
    expect(res.status).toBe(200);
    expect(actionOf(res.body).status).toBe("rejected");
    expect(actionOf(res.body).decidedBy).toBe("operator");

    const rows = await db.pool.query(
      "SELECT id FROM machine_categories WHERE name = 'Vintage AC RMPU'"
    );
    expect(rows.rows).toEqual([]);
  });

  it("allocates dense per-project serials across approvals and rejections", async () => {
    const consigneeId = await seedConsignee("South Central Railway");
    const categoryId = await seedCategory();
    const agency = await propose("create_master_value", {
      kind: "inspection_agency",
      name: "TCE",
    });
    await approve(agency.id);
    const agencyRow = await db.pool.query<{ id: number }>(
      "SELECT id FROM inspection_agencies WHERE name = 'TCE'"
    );
    const agencyId = agencyRow.rows[0]?.id;
    if (agencyId === undefined) {
      throw new Error("agency missing");
    }

    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "existing", masterRowId: agencyId },
        poNumber: "PO-2026-003",
        initialLots: [{ quantityRmpu: 90 }],
      })
    );
    const approved = await approve(project.id);
    const projectId = actionOf(approved.body).result?.projectId;
    if (projectId === undefined) {
      throw new Error("project not created");
    }
    const lotRow = await db.pool.query<{ id: number }>(
      "SELECT id FROM lots WHERE project_id = $1 ORDER BY seq LIMIT 1",
      [projectId]
    );
    const lotId = lotRow.rows[0]?.id;
    if (lotId === undefined) {
      throw new Error("lot missing");
    }

    // Change 1: MA-style lot edit 90 → 10.
    const edit1 = await propose("update_lot", {
      projectId,
      lotId,
      quantityRmpu: 10,
    });
    expect(edit1.rendering.items[0]?.oldValue).toBe("90 RMPUs");
    expect(edit1.rendering.items[0]?.newValue).toBe("10 RMPUs");
    expect((await approve(edit1.id)).status).toBe(200);

    // Change 2 approved, then a rejected proposal must NOT consume a number.
    const edit2 = await propose("update_lot", {
      projectId,
      lotId,
      status: "in_production",
    });
    expect((await approve(edit2.id)).status).toBe(200);
    const doomed = await propose("update_lot", {
      projectId,
      lotId,
      quantityRmpu: 999,
    });
    expect((await reject(doomed.id)).status).toBe(200);

    // Changes 3 and 4 ride one MA-style field amendment.
    const maDocumentId = await seedMaDocument("PO-2026-003");
    const amend = await propose("apply_field_changes", {
      projectId,
      maDocumentId,
      changes: [
        {
          field: "totalValuePaise",
          newValue: 24_00_00_000,
          quote: "total value revised vide MA1 sr.1",
        },
        {
          field: "hsnCode",
          newValue: "8479",
          quote: "HSN revised vide MA1 sr.2",
        },
      ],
    });
    expect((await approve(amend.id)).status).toBe(200);

    const serials = await serialsFor(projectId);
    expect(serials.map((s) => [s.srNo, s.field])).toEqual([
      [1, "quantityRmpu"],
      [2, "status"],
      [3, "totalValuePaise"],
      [4, "hsnCode"],
    ]);
    expect(serials[0]?.oldValue).toBe(90);
    expect(serials[0]?.newValue).toBe(10);
    expect(serials[0]?.lotId).toBe(lotId);
    expect(serials[2]?.oldValue).toBe(25_00_00_000);
    expect(serials[2]?.quote).toContain("MA1 sr.1");
  });

  it("writes a ledger row when a standalone lot is created", async () => {
    const consigneeId = await seedConsignee("Integral Coach Factory");
    const categoryId = await seedCategory();
    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "existing", masterRowId: 1 },
        poNumber: "PO-2026-004",
        // A PO with no phases: the standalone lot here plays the MA-creates-
        // Lot1 amendment, which is why it must land in the ledger.
        initialLots: [],
      })
    );
    // masterRowId 1 belongs to the first seeded agency (RITES, applied above).
    const approved = await approve(project.id);
    const projectId = actionOf(approved.body).result?.projectId;
    if (projectId === undefined) {
      throw new Error("project not created");
    }

    const lot = await propose("create_lot", {
      projectId,
      seq: 1,
      quantityRmpu: 10,
      endDate: "2026-12-31",
    });
    const res = await approve(lot.id);
    expect(res.status).toBe(200);

    const serials = await serialsFor(projectId);
    expect(serials).toHaveLength(1);
    expect(serials[0]?.field).toBe("lotCreated");
    expect(serials[0]?.newValue).toMatchObject({ seq: 1, quantityRmpu: 10 });
    expect(serials[0]?.lotId).toBe(actionOf(res.body).result?.lotId);
  });

  it("records manual operator entries in the ledger", async () => {
    const consigneeId = await seedConsignee("East Coast Railway");
    const categoryId = await seedCategory();
    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "existing", masterRowId: 1 },
        poNumber: "PO-2026-005",
      })
    );
    const approved = await approve(project.id);
    const projectId = actionOf(approved.body).result?.projectId;
    if (projectId === undefined) {
      throw new Error("project not created");
    }

    const entry = await propose("manual_entry", {
      projectId,
      field: "gstRate",
      newValue: 18,
    });
    expect((await approve(entry.id)).status).toBe(200);

    const row = await db.pool.query<{ gst_rate: string }>(
      "SELECT gst_rate FROM projects WHERE id = $1",
      [projectId]
    );
    expect(Number(row.rows[0]?.gst_rate)).toBe(18);
    const serials = await serialsFor(projectId);
    expect(serials[0]?.field).toBe("gstRate");
    expect(serials[0]?.oldValue).toBeNull();
    expect(serials[0]?.newValue).toBe(18);
  });

  it("serializes concurrent approvals with dense serials", async () => {
    const consigneeId = await seedConsignee("Western Railway");
    const categoryId = await seedCategory();
    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "existing", masterRowId: 1 },
        poNumber: "PO-2026-006",
        initialLots: [{ quantityRmpu: 30 }],
      })
    );
    const approved = await approve(project.id);
    const projectId = actionOf(approved.body).result?.projectId;
    if (projectId === undefined) {
      throw new Error("project not created");
    }
    const lotRow = await db.pool.query<{ id: number }>(
      "SELECT id FROM lots WHERE project_id = $1 ORDER BY seq LIMIT 1",
      [projectId]
    );
    const lotId = lotRow.rows[0]?.id;
    if (lotId === undefined) {
      throw new Error("lot missing");
    }

    const e1 = await propose("update_lot", {
      projectId,
      lotId,
      quantityRmpu: 31,
    });
    const e2 = await propose("update_lot", {
      projectId,
      lotId,
      status: "ready",
    });
    const results = await Promise.all([approve(e1.id), approve(e2.id)]);
    for (const res of results) {
      expect(res.status).toBe(200);
    }
    const serials = await serialsFor(projectId);
    expect(serials.map((s) => s.srNo).sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it("requires a source quote on every MA-sourced change", async () => {
    const consigneeId = await seedConsignee("Quoting Railway");
    const categoryId = await seedCategory();
    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "existing", masterRowId: 1 },
        poNumber: "PO-2026-007",
      })
    );
    const approved = await approve(project.id);
    const projectId = actionOf(approved.body).result?.projectId;
    if (projectId === undefined) {
      throw new Error("project not created");
    }

    const res = await post("/api/actions", {
      actionType: "apply_field_changes",
      payload: {
        projectId,
        changes: [{ field: "hsnCode", newValue: "9403" }],
      },
    });
    expect(res.status).toBe(400);
    expect((res.body["error"] as { message: string }).message).toContain(
      "quote"
    );
  });

  it("rejects a party reference pointing at the wrong master kind", async () => {
    const consigneeId = await seedConsignee("Wrong Kind Railway");
    const categoryId = await seedCategory();
    const department = await propose("create_department", {
      name: "Stores",
      email: "stores@prag.example",
    });
    expect((await approve(department.id)).status).toBe(200);

    const project = await propose(
      "create_project",
      createProjectPayload({
        consigneeId,
        categoryId,
        agencyRef: { mode: "new", pendingActionId: department.id },
        poNumber: "PO-2026-008",
      })
    );
    const res = await approve(project.id);
    expect(res.status).toBe(409);
    expect((res.body["error"] as { message: string }).message).toContain(
      "not an applied inspection_agency"
    );
  });

  it("creates a document type through an approved action", async () => {
    const action = await propose("add_document_type", {
      name: "Dispatch Clearance Certificate",
      description: "Issued with each dispatch",
    });
    expect((await approve(action.id)).status).toBe(200);
    const rows = await db.pool.query<{ name: string }>(
      "SELECT name FROM document_types WHERE name = 'Dispatch Clearance Certificate'"
    );
    expect(rows.rows).toHaveLength(1);
  });

  it("rejects duplicate master-value creation at apply time", async () => {
    const action = await propose("create_master_value", {
      kind: "consignee",
      name: "Integral Coach Factory",
    });
    const res = await approve(action.id);
    expect(res.status).toBe(409);
    expect((res.body["error"] as { type: string; message: string }).type).toBe(
      "apply_failed"
    );
    expect((res.body["error"] as { message: string }).message).toContain(
      "already exists in master data"
    );
    const view = await app.inject({
      method: "GET",
      path: `/api/actions/${action.id}`,
    });
    expect((view.json() as { action: ActionView }).action.status).toBe(
      "failed"
    );
  });

  it("guards double decisions and invalid proposals", async () => {
    const action = await propose("create_master_value", {
      kind: "department",
      name: "Quality Assurance",
      email: "qa@prag.example",
    });
    expect((await approve(action.id)).status).toBe(200);
    const second = await approve(action.id);
    expect(second.status).toBe(409);
    expect((second.body["error"] as { type: string }).type).toBe("conflict");

    const unknown = await post("/api/actions", {
      actionType: "grant_credits",
      payload: {},
    });
    expect(unknown.status).toBe(400);

    const invalid = await post("/api/actions", {
      actionType: "create_department",
      payload: { name: "Stores" },
    });
    expect(invalid.status).toBe(400);
    expect((invalid.body["error"] as { message: string }).message).toContain(
      "email"
    );

    const list = await app.inject({
      method: "GET",
      path: "/api/actions?status=pending",
    });
    expect(list.statusCode).toBe(200);
  });
});
