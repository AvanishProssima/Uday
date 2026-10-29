import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runMigrations } from "../../src/db/migrate.js";
import { createTestDb, sweepStaleTestDbs, type TestDb } from "../support/db.js";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.close();
});

async function tableExists(name: string): Promise<boolean> {
  const res = await db.pool.query<{ exists: boolean }>(
    "SELECT to_regclass($1) IS NOT NULL AS exists",
    [`public.${name}`]
  );
  return res.rows[0]?.exists === true;
}

describe("runMigrations", () => {
  it("applies the schema to a fresh throwaway database", async () => {
    for (const table of [
      "consignees",
      "inspection_agencies",
      "machine_categories",
      "departments",
      "document_types",
      "projects",
      "lots",
      "documents",
      "pending_actions",
      "changes",
      "lot_document_requirements",
      "category_default_documents",
      "templates",
      "template_placeholder_maps",
      "events",
      "schema_migrations",
    ]) {
      expect(await tableExists(table), table).toBe(true);
    }
  });

  it("is a no-op on a second run", async () => {
    const second = await runMigrations(db.pool);
    expect(second).toEqual([]);
  });

  it("fails when an applied migration file changes on disk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "prag-migrations-"));
    await writeFile(
      join(dir, "0001_initial.sql"),
      "-- tampered content\nSELECT 1;\n"
    );
    await expect(runMigrations(db.pool, dir)).rejects.toThrow(
      /changed after it was applied/
    );
  });

  it("seeds the three fixed RMPU categories", async () => {
    const res = await db.pool.query<{ name: string }>(
      "SELECT name FROM machine_categories ORDER BY name"
    );
    expect(res.rows.map((row) => row.name)).toEqual([
      "Flat AC RMPU",
      "LHB Bellow Duct",
      "Reverse Cycle RMPU",
    ]);
  });

  it("enforces unique per-project change serials (exact columns)", async () => {
    const res = await db.pool.query<{ relname: string }>(
      `SELECT i.relname
       FROM pg_index ix
       JOIN pg_class i ON i.oid = ix.indexrelid
       JOIN pg_class t ON t.oid = ix.indrelid
       JOIN pg_attribute a1
         ON a1.attrelid = t.oid AND a1.attname = 'project_id'
       JOIN pg_attribute a2
         ON a2.attrelid = t.oid AND a2.attname = 'sr_no'
       WHERE t.relname = 'changes'
         AND ix.indisunique
         AND ix.indnatts = 2
         AND ix.indkey[0] = a1.attnum
         AND ix.indkey[1] = a2.attnum`
    );
    expect(res.rows.length).toBeGreaterThanOrEqual(1);
  });

  it("constrains pending_action statuses", async () => {
    await expect(
      db.pool.query(
        `INSERT INTO pending_actions (action_type, payload, rendering, status)
         VALUES ('create_lot', '{}', '{}', 'vanished')`
      )
    ).rejects.toThrow();
  });

  it("requires an email on every department", async () => {
    await expect(
      db.pool.query("INSERT INTO departments (name) VALUES ('stores')")
    ).rejects.toThrow();
  });

  it("requires a department on email-sourced document requirements", async () => {
    const category = await db.pool.query<{ id: string }>(
      "SELECT id FROM machine_categories ORDER BY id LIMIT 1"
    );
    const project = await db.pool.query<{ id: string }>(
      `INSERT INTO projects (name, po_number, machine_category_id, rmpu_type, start_date)
       VALUES ('p', 'PO-T2-1', $1, 1, '2026-11-01') RETURNING id`,
      [category.rows[0]?.id]
    );
    const lot = await db.pool.query<{ id: string }>(
      `INSERT INTO lots (project_id, seq, quantity_rmpu)
       VALUES ($1, 1, 10) RETURNING id`,
      [project.rows[0]?.id]
    );
    const docType = await db.pool.query<{ id: string }>(
      `INSERT INTO document_types (name) VALUES ('Migration Test Report') RETURNING id`
    );
    await expect(
      db.pool.query(
        `INSERT INTO lot_document_requirements
           (lot_id, document_type_id, source)
         VALUES ($1, $2, 'email')`,
        [lot.rows[0]?.id, docType.rows[0]?.id]
      )
    ).rejects.toThrow(/email_needs_department/);
  });
});

describe("runMigrations on a pre-checksum schema_migrations table", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
    // Simulate a database provisioned by the pre-checksum runner: applied
    // rows exist, checksums absent.
    await db.pool.query("ALTER TABLE schema_migrations DROP COLUMN checksum");
  });

  afterAll(async () => {
    await db.close();
  });

  it("adds the checksum column, backfills, and stays a no-op after", async () => {
    const applied = await runMigrations(db.pool);
    expect(applied).toEqual([]);
    const rows = await db.pool.query<{ checksum: string | null }>(
      "SELECT checksum FROM schema_migrations ORDER BY name"
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows) {
      expect(row.checksum).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(await runMigrations(db.pool)).toEqual([]);
  });
});

describe("sweepStaleTestDbs", () => {
  it("drops only prag_test_* databases older than an hour", async () => {
    const adminUrl = "postgres://prag:prag@127.0.0.1:5434/postgres";
    const staleName = `prag_test_${Date.now() - 2 * 60 * 60 * 1000}_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const admin = new pg.Pool({ connectionString: adminUrl });
    try {
      await admin.query(`CREATE DATABASE "${staleName}"`);
    } finally {
      await admin.end();
    }
    const dropped = await sweepStaleTestDbs(adminUrl);
    expect(dropped).toContain(staleName);
    // The live harness database (created moments ago) must survive.
    const alive = await (async () => {
      const check = new pg.Pool({ connectionString: adminUrl });
      try {
        const res = await check.query<{ datname: string }>(
          "SELECT datname FROM pg_database WHERE datname = $1",
          [db.databaseName]
        );
        return res.rows.length === 1;
      } finally {
        await check.end();
      }
    })();
    expect(alive).toBe(true);
  });
});
