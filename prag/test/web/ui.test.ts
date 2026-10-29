import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { buildApp } from "../../src/http/app.js";
import { loadConfig } from "../../src/config.js";
import { LocalDiskStorage } from "../../src/storage/local_disk.js";
import { createTestDb, type TestDb } from "../support/db.js";

let db: TestDb;
let app: FastifyInstance;

const TOKEN = "operator-secret-token";

beforeAll(async () => {
  db = await createTestDb();
  const storageRoot = await mkdtemp(join(tmpdir(), "prag-storage-"));
  app = buildApp(loadConfig({ NODE_ENV: "test", OPERATOR_TOKEN: TOKEN }), {
    pool: db.pool,
    storage: new LocalDiskStorage(storageRoot),
  });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

async function login(): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/login",
    payload: { token: TOKEN },
  });
  expect(res.statusCode).toBe(302);
  const cookie = res.cookies.find((c) => c.name === "prag_session");
  if (cookie === undefined) {
    throw new Error("no session cookie issued");
  }
  return `${cookie.name}=${cookie.value}`;
}

function get(url: string, cookie?: string) {
  return app.inject({
    method: "GET",
    url,
    headers: cookie === undefined ? {} : { cookie },
  });
}

function post(url: string, payload: object, cookie?: string) {
  return app.inject({
    method: "POST",
    url,
    payload,
    headers: cookie === undefined ? {} : { cookie },
  });
}

let masterSeq = 0;

/** Seeds a fresh consignee + agency pair so each proposal is self-contained. */
async function seedMasterPair(): Promise<{
  consigneeId: number;
  agencyId: number;
}> {
  masterSeq += 1;
  const suffix = String(masterSeq);
  const consignee = await db.pool.query<{ id: number }>(
    "INSERT INTO consignees (name) VALUES ($1) RETURNING id",
    [`UI Consignee ${suffix}`]
  );
  const agency = await db.pool.query<{ id: number }>(
    "INSERT INTO inspection_agencies (name) VALUES ($1) RETURNING id",
    [`UI Agency ${suffix}`]
  );
  const consigneeId = consignee.rows[0]?.id;
  const agencyId = agency.rows[0]?.id;
  if (consigneeId === undefined || agencyId === undefined) {
    throw new Error("master seed failed");
  }
  return { consigneeId, agencyId };
}

let poSeq = 0;

async function proposeCreateProject(name = "UI Test Project"): Promise<number> {
  poSeq += 1;
  const { consigneeId, agencyId } = await seedMasterPair();
  const category = await db.pool.query<{ id: number }>(
    "SELECT id FROM machine_categories WHERE name = 'Flat AC RMPU'"
  );
  const categoryId = category.rows[0]?.id;
  if (categoryId === undefined) {
    throw new Error("category seed missing");
  }
  const res = await post(
    "/api/actions",
    {
      actionType: "create_project",
      payload: {
        name,
        poNumber: `PO-UI-${String(poSeq)}`,
        consignee: { mode: "existing", masterRowId: consigneeId },
        inspectionAgency: { mode: "existing", masterRowId: agencyId },
        machineCategory: { mode: "existing", masterRowId: categoryId },
        rmpuType: 1,
        startDate: "2026-11-01",
        poEndDate: "2027-05-31",
        totalValuePaise: 10_00_00_000,
        initialLots: [{ quantityRmpu: 10, endDate: "2026-12-31" }],
      },
      proposedBy: "test-agent",
    },
    undefined
  );
  // The JSON API is session-free by contract (UI routes carry the session).
  const body = res.json() as { action?: { id: number } };
  if (body.action === undefined) {
    throw new Error(`propose failed: ${res.body}`);
  }
  return body.action.id;
}

describe("operator UI auth", () => {
  it("redirects anonymous visits to /login", async () => {
    const res = await get("/queue");
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/login");
  });

  it("rejects a wrong token and issues a session on the right one", async () => {
    const bad = await post("/login", { token: "wrong" });
    expect(bad.statusCode).toBe(401);
    expect(bad.body).toContain("Invalid token");

    const cookie = await login();
    const queue = await get("/queue", cookie);
    expect(queue.statusCode).toBe(200);
    expect(queue.body).toContain("Approval queue");
  });

  it("denies logins entirely when the token is unconfigured", async () => {
    const storageRoot = await mkdtemp(join(tmpdir(), "prag-storage-"));
    const bare = buildApp(loadConfig({ NODE_ENV: "test" }), {
      pool: db.pool,
      storage: new LocalDiskStorage(storageRoot),
    });
    const res = await bare.inject({
      method: "POST",
      url: "/login",
      payload: { token: TOKEN },
    });
    expect(res.statusCode).toBe(401);
    await bare.close();
  });
});

describe("approval queue flows", () => {
  it("lists pending actions with briefing and approves them end-to-end", async () => {
    const cookie = await login();
    const actionId = await proposeCreateProject();

    const queue = await get("/queue", cookie);
    expect(queue.statusCode).toBe(200);
    expect(queue.body).toContain("UI Test Project");
    expect(queue.body).toContain("Approve");
    expect(queue.body).toContain("Edit before approving");

    const approve = await post(
      `/actions/${String(actionId)}/approve`,
      {},
      cookie
    );
    expect(approve.statusCode).toBe(302);
    const row = await db.pool.query<{ status: string }>(
      "SELECT status FROM pending_actions WHERE id = $1",
      [actionId]
    );
    expect(row.rows[0]?.status).toBe("applied");
  });

  it("edits a pending action before approval and applies the correction", async () => {
    const cookie = await login();
    const actionId = await proposeCreateProject();

    const editForm = await get(`/actions/${String(actionId)}/edit`, cookie);
    expect(editForm.statusCode).toBe(200);
    expect(editForm.body).toContain("Edit action");
    expect(editForm.body).toContain("UI Test Project");

    // Correct the name + the total value via the form.
    const saved = await post(
      `/actions/${String(actionId)}/edit`,
      {
        name: "Corrected Project Name",
        poNumber: "PO-UI-001",
        startDate: "2026-11-01",
        poEndDate: "2027-05-31",
        totalValuePaise: "120000000",
        gstRate: "18",
        hsnCode: "8479",
        description: "",
      },
      cookie
    );
    expect(saved.statusCode).toBe(302);

    // The queue now shows the corrected title.
    const queue = await get("/queue", cookie);
    expect(queue.body).toContain("Corrected Project Name");
    expect(queue.body).not.toContain("UI Test Project");

    // Approving applies the CORRECTED payload (AC).
    const approve = await post(
      `/actions/${String(actionId)}/approve`,
      {},
      cookie
    );
    expect(approve.statusCode).toBe(302);
    const row = await db.pool.query<{
      payload: { name: string };
      status: string;
    }>("SELECT payload, status FROM pending_actions WHERE id = $1", [actionId]);
    expect(row.rows[0]?.payload.name).toBe("Corrected Project Name");
    expect(row.rows[0]?.status).toBe("applied");
    const project = await db.pool.query<{ name: string }>(
      "SELECT name FROM projects WHERE name = 'Corrected Project Name'"
    );
    expect(project.rows).toHaveLength(1);
  });

  it("rejects a pending action from the queue", async () => {
    const cookie = await login();
    const actionId = await proposeCreateProject();
    const reject = await post(
      `/actions/${String(actionId)}/reject`,
      {},
      cookie
    );
    expect(reject.statusCode).toBe(302);
    const row = await db.pool.query<{ status: string }>(
      "SELECT status FROM pending_actions WHERE id = $1",
      [actionId]
    );
    expect(row.rows[0]?.status).toBe("rejected");
  });

  it("shows the project page with lots and the change log", async () => {
    const cookie = await login();
    // Seed a real project + one applied change directly.
    const category = await db.pool.query<{ id: number }>(
      "SELECT id FROM machine_categories WHERE name = 'Flat AC RMPU'"
    );
    const seed = await db.pool.query<{ id: number }>(
      `INSERT INTO projects (name, po_number, machine_category_id, rmpu_type, start_date)
       VALUES ('Seeded UI Project', 'PO-UI-002', $1, 2, '2026-11-01')
       RETURNING id`,
      [category.rows[0]?.id]
    );
    const projectId = seed.rows[0]?.id;
    if (projectId === undefined) {
      throw new Error("seed failed");
    }
    await db.pool.query(
      "INSERT INTO lots (project_id, seq, quantity_rmpu) VALUES ($1, 1, 10)",
      [projectId]
    );
    const action = await post(
      "/api/actions",
      {
        actionType: "manual_entry",
        payload: { projectId, field: "gstRate", newValue: 18 },
        proposedBy: "test-agent",
      },
      undefined
    );
    const actionId = (action.json() as { action: { id: number } }).action.id;
    await post(`/actions/${String(actionId)}/approve`, {}, cookie);

    const page = await get(`/projects/${String(projectId)}`, cookie);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Seeded UI Project");
    expect(page.body).toContain("Change log");
    expect(page.body).toContain("gstRate");
    expect(page.body).toContain("18");
  });

  it("guards decided actions from editing and from crafted decisions", async () => {
    const cookie = await login();
    const actionId = await proposeCreateProject();
    await post(`/actions/${String(actionId)}/reject`, {}, cookie);
    const edit = await get(`/actions/${String(actionId)}/edit`, cookie);
    expect(edit.statusCode).toBe(409);
    const craftedApprove = await post(
      `/actions/${String(actionId)}/approve`,
      {},
      cookie
    );
    expect(craftedApprove.statusCode).toBe(409);
    expect(craftedApprove.body).toContain("rejected");
    const craftedEdit = await post(
      `/actions/${String(actionId)}/edit`,
      { name: "smuggled" },
      cookie
    );
    expect(craftedEdit.statusCode).toBe(409);
  });

  it("escapes payload markup in the edit form (XSS regression)", async () => {
    const cookie = await login();
    const hostile = await proposeCreateProject("<script>alert('xss')</script>");
    const edit = await get(`/actions/${String(hostile)}/edit`, cookie);
    expect(edit.statusCode).toBe(200);
    expect(edit.body).not.toContain("<script>alert");
    expect(edit.body).toContain("&lt;script&gt;");
    // The queue's action title is escaped too.
    const queue = await get("/queue", cookie);
    expect(queue.body).not.toContain("<script>alert");
  });
});
