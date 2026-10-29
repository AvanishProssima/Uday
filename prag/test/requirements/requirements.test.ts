import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { buildApp } from "../../src/http/app.js";
import { loadConfig } from "../../src/config.js";
import { LocalDiskStorage } from "../../src/storage/local_disk.js";
import {
  defaultDocumentTypeIds,
  transitionRequirement,
} from "../../src/requirements/requirements.js";
import { createTestDb, type TestDb } from "../support/db.js";

let db: TestDb;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb();
  const storageRoot = await mkdtemp(join(tmpdir(), "prag-storage-"));
  app = buildApp(loadConfig({ NODE_ENV: "test", OPERATOR_TOKEN: "tok" }), {
    pool: db.pool,
    storage: new LocalDiskStorage(storageRoot),
  });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

async function seedLot(): Promise<{
  projectId: number;
  lotId: number;
  categoryId: number;
}> {
  const category = await db.pool.query<{ id: number }>(
    "SELECT id FROM machine_categories WHERE name = 'Flat AC RMPU'"
  );
  const categoryId = category.rows[0]?.id;
  if (categoryId === undefined) {
    throw new Error("category missing");
  }
  const project = await db.pool.query<{ id: number }>(
    `INSERT INTO projects (name, po_number, machine_category_id, rmpu_type, start_date)
     VALUES ('Req Project', $1, $2, 1, '2026-11-01') RETURNING id`,
    [
      `PO-REQ-${String(Date.now())}-${String(Math.floor(Math.random() * 10_000))}`,
      categoryId,
    ]
  );
  const projectId = project.rows[0]?.id;
  if (projectId === undefined) {
    throw new Error("project seed failed");
  }
  const lot = await db.pool.query<{ id: number }>(
    "INSERT INTO lots (project_id, seq, quantity_rmpu) VALUES ($1, 1, 10) RETURNING id",
    [projectId]
  );
  const lotId = lot.rows[0]?.id;
  if (lotId === undefined) {
    throw new Error("lot seed failed");
  }
  return { projectId, lotId, categoryId };
}

describe("default checklists (migration 0004)", () => {
  it("seeds the four operator-made document types as defaults per category", async () => {
    const defaults = await defaultDocumentTypeIds(db.pool, 1);
    expect(defaults).toHaveLength(4);
    const names = await db.pool.query<{ name: string }>(
      `SELECT dt.name FROM category_default_documents cdd
       JOIN document_types dt ON dt.id = cdd.document_type_id
       WHERE cdd.machine_category_id = 1 ORDER BY dt.name`
    );
    expect(names.rows.map((row) => row.name)).toEqual([
      "Internal Test Report",
      "Offer Letter",
      "Packing List",
      "Warranty Certificate",
    ]);
    // Every category carries the same default set.
    for (const categoryId of [2, 3]) {
      expect(await defaultDocumentTypeIds(db.pool, categoryId)).toHaveLength(4);
    }
  });
});

describe("document requirements", () => {
  it("creates upload requirements without a department and email requirements only with one", async () => {
    const { lotId } = await seedLot();
    const docType = await defaultDocumentTypeIds(db.pool, 1);

    const uploadRes = await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: { documentTypeId: docType[0], source: "upload" },
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploaded = uploadRes.json() as {
      requirement: { id: number; status: string };
    };
    expect(uploaded.requirement.status).toBe("requested");

    const duplicate = await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: { documentTypeId: docType[0], source: "upload" },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(
      (duplicate.json() as { error: { message: string } }).error.message
    ).toContain("already required");

    const emailNoDept = await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: { documentTypeId: docType[1], source: "email" },
    });
    expect(emailNoDept.statusCode).toBe(400);
    expect(
      (emailNoDept.json() as { error: { message: string } }).error.message
    ).toContain("department");

    const department = await db.pool.query<{ id: number }>(
      "INSERT INTO departments (name, email) VALUES ('QA', 'qa@prag.example') RETURNING id"
    );
    const emailWithDept = await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: {
        documentTypeId: docType[1],
        source: "email",
        departmentId: department.rows[0]?.id,
      },
    });
    expect(emailWithDept.statusCode).toBe(201);
  });

  it("enforces the forward-only state machine", async () => {
    const { lotId } = await seedLot();
    const docType = (await defaultDocumentTypeIds(db.pool, 1))[0];
    const created = await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: { documentTypeId: docType, source: "upload" },
    });
    const requirementId = (created.json() as { requirement: { id: number } })
      .requirement.id;

    // requested → attached is a legal skip; then attached is terminal.
    const attach = await transitionRequirement(db.pool, {
      requirementId,
      toStatus: "attached",
    });
    expect(attach.isOk()).toBe(true);
    const regress = await transitionRequirement(db.pool, {
      requirementId,
      toStatus: "sourced",
    });
    expect(regress.isErr()).toBe(true);
    if (regress.isErr()) {
      expect(regress.error.type).toBe("conflict");
      expect(regress.error.message).toContain("terminal");
    }
  });

  it("walks requested → sourced → attached with a linked document", async () => {
    const { lotId } = await seedLot();
    const docType = (await defaultDocumentTypeIds(db.pool, 1))[0];
    const created = await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: { documentTypeId: docType, source: "upload" },
    });
    const requirementId = (created.json() as { requirement: { id: number } })
      .requirement.id;
    const document = await db.pool.query<{ id: number }>(
      `INSERT INTO documents (doc_kind, sha256, storage_key)
       VALUES ('collected', $1, 'documents/req-test') RETURNING id`,
      [`sha-req-${String(requirementId)}`]
    );
    const documentId = document.rows[0]?.id;
    if (documentId === undefined) {
      throw new Error("document seed failed");
    }

    const sourced = await app.inject({
      method: "POST",
      url: "/api/requirements/transition",
      payload: { requirementId, toStatus: "sourced", documentId },
    });
    expect(sourced.statusCode).toBe(200);
    const attached = await app.inject({
      method: "POST",
      url: "/api/requirements/transition",
      payload: { requirementId, toStatus: "attached" },
    });
    expect(attached.statusCode).toBe(200);
    const final = (
      attached.json() as {
        requirement: { status: string; documentId: number | null };
      }
    ).requirement;
    expect(final.status).toBe("attached");
    expect(final.documentId).toBe(documentId);

    const reject = await app.inject({
      method: "POST",
      url: "/api/requirements/transition",
      payload: { requirementId, toStatus: "sourced" },
    });
    expect(reject.statusCode).toBe(409);
  });

  it("creates a missing department through the approved action, then uses it", async () => {
    const department = await app.inject({
      method: "POST",
      url: "/api/actions",
      payload: {
        actionType: "create_department",
        payload: { name: "Design", email: "design@prag.example" },
        proposedBy: "test-agent",
      },
    });
    const actionId = (department.json() as { action: { id: number } }).action
      .id;
    const approved = await app.inject({
      method: "POST",
      url: `/api/actions/${String(actionId)}/approve`,
      payload: { decidedBy: "operator" },
    });
    expect(approved.statusCode).toBe(200);

    const { lotId } = await seedLot();
    const docType = (await defaultDocumentTypeIds(db.pool, 1))[0];
    const departmentRow = await db.pool.query<{ id: number }>(
      "SELECT id FROM departments WHERE name = 'Design'"
    );
    const res = await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: {
        documentTypeId: docType,
        source: "email",
        departmentId: departmentRow.rows[0]?.id,
      },
    });
    expect(res.statusCode).toBe(201);
  });

  it("renders the per-lot requirement UI on the project page", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/login",
      payload: { token: "tok" },
    });
    const cookie = `${login.cookies[0]?.name ?? "prag_session"}=${login.cookies[0]?.value ?? ""}`;
    const { projectId, lotId } = await seedLot();
    const docType = (await defaultDocumentTypeIds(db.pool, 1))[0];
    if (docType === undefined) {
      throw new Error("no default document type");
    }
    await app.inject({
      method: "POST",
      url: `/api/lots/${String(lotId)}/requirements`,
      payload: { documentTypeId: docType, source: "upload" },
    });

    const page = await app.inject({
      method: "GET",
      url: `/projects/${String(projectId)}`,
      headers: { cookie },
    });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("document requirements");
    expect(page.body).toContain("Packing List");
    expect(page.body).toContain("Add requirement");

    const formPost = await app.inject({
      method: "POST",
      url: `/lots/${String(lotId)}/requirements`,
      // The UI form route is session-scoped: carry the operator cookie.
      headers: { cookie },
      payload: {
        // A DIFFERENT document type — same lot+type twice is a duplicate and
        // the schema rightly rejects it.
        documentTypeId: String(docType + 1),
        source: "upload",
        departmentId: "",
      },
    });
    expect(formPost.statusCode).toBe(302);
    const count = await db.pool.query<{ count: string }>(
      "SELECT count(*) AS count FROM lot_document_requirements WHERE lot_id = $1",
      [lotId]
    );
    expect(Number(count.rows[0]?.count)).toBe(2);
  });
});
