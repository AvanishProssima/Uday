import { randomUUID } from "node:crypto";

import pg from "pg";

import { runMigrations } from "../../src/db/migrate.js";
import "../../src/db/pgtypes.js";

/**
 * Test database harness: provisions a THROWAWAY database per run on the prag
 * Postgres server, migrates it, and drops it on close — tests never share
 * state and never touch the dev database (`prag`).
 *
 * Database names encode the creation timestamp (`prag_test_<epoch>_<rand>`)
 * so the startup sweep can drop databases leaked by crashed runs (SIGKILL
 * skips close()); anything older than one hour is garbage.
 *
 * The admin URL points at the same server as the dev DATABASE_URL default
 * (postgres://prag:prag@127.0.0.1:5434 — the container user is a superuser,
 * so it can create/drop databases). Pass an explicit adminUrl to point tests
 * elsewhere.
 */

const DEFAULT_ADMIN_URL = "postgres://prag:prag@127.0.0.1:5434/postgres";
const STALE_DB_AGE_MS = 60 * 60 * 1000;
const DB_NAME_PREFIX = "prag_test_";

async function withAdmin<T>(
  adminUrl: string,
  fn: (admin: pg.Pool) => Promise<T>
): Promise<T> {
  const admin = new pg.Pool({ connectionString: adminUrl });
  try {
    return await fn(admin);
  } finally {
    await admin.end();
  }
}

/** Drops prag_test_* databases created more than STALE_DB_AGE_MS ago. */
export async function sweepStaleTestDbs(
  adminUrl = DEFAULT_ADMIN_URL,
  nowMs = Date.now()
): Promise<string[]> {
  return withAdmin(adminUrl, async (admin) => {
    const res = await admin.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE datname LIKE $1",
      [`${DB_NAME_PREFIX}%`]
    );
    const dropped: string[] = [];
    for (const row of res.rows) {
      const epoch = Number(
        row.datname.slice(DB_NAME_PREFIX.length).split("_")[0]
      );
      if (!Number.isFinite(epoch) || nowMs - epoch < STALE_DB_AGE_MS) {
        continue;
      }
      await admin.query(`DROP DATABASE "${row.datname}"`);
      dropped.push(row.datname);
    }
    return dropped;
  });
}

export type TestDb = {
  pool: pg.Pool;
  databaseName: string;
  close(): Promise<void>;
};

export async function createTestDb(
  adminUrl = DEFAULT_ADMIN_URL
): Promise<TestDb> {
  await sweepStaleTestDbs(adminUrl);
  const epochMs = Date.now();
  const databaseName = `${DB_NAME_PREFIX}${epochMs}_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  await withAdmin(adminUrl, (admin) =>
    admin.query(`CREATE DATABASE "${databaseName}"`)
  );

  const dbUrl = new URL(adminUrl);
  dbUrl.pathname = `/${databaseName}`;
  const pool = new pg.Pool({ connectionString: dbUrl.toString() });
  await runMigrations(pool);

  return {
    pool,
    databaseName,
    close: async () => {
      await pool.end();
      await withAdmin(adminUrl, (admin) =>
        admin.query(`DROP DATABASE "${databaseName}"`)
      );
    },
  };
}
