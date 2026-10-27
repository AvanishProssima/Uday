import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Pool } from "pg";

/**
 * Ordered plain-SQL migration runner. Each file under migrations/ applies
 * fully inside one transaction, recorded in schema_migrations with its sha256;
 * re-running is a no-op, and an applied file that changed on disk fails the
 * run (migrations are immutable once applied — edit forward with a new file).
 *
 * NB: the per-migration transaction means no CREATE INDEX CONCURRENTLY here —
 * such DDL must run out-of-band. Two concurrent runs serialize on a fixed
 * advisory lock for the whole run.
 */

// Fixed key: pg_advisory_lock(key) serializes runners cluster-wide (session
// lock, held for the run, released in finally). Any constant works.
const MIGRATION_LOCK_KEY = 841277715;

function defaultMigrationsDir(): string {
  // Works from src/db (tsx, vitest) and from dist/db (tsc build) alike: both
  // are one level below the app root.
  return join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "migrations"
  );
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function runMigrations(
  pool: Pool,
  migrationsDir = defaultMigrationsDir()
): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        checksum CHAR(64),
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    // CREATE TABLE IF NOT EXISTS never evolves an existing table (databases
    // provisioned before the checksum ledger); add the column and backfill
    // checksums for rows the older runner wrote.
    await client.query(
      "ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum CHAR(64)"
    );
    const applied = await client.query<{
      name: string;
      checksum: string | null;
    }>("SELECT name, checksum FROM schema_migrations");
    const appliedByName = new Map(
      applied.rows.map((row) => [row.name, row.checksum])
    );

    const files = (await readdir(migrationsDir))
      .filter((name) => name.endsWith(".sql"))
      .sort();

    const newlyApplied: string[] = [];
    for (const name of files) {
      const sql = await readFile(join(migrationsDir, name), "utf8");
      const checksum = sha256(sql);
      const appliedChecksum = appliedByName.get(name);
      if (appliedChecksum !== undefined) {
        if (appliedChecksum === null) {
          // Row written by the pre-checksum runner: adopt the file's hash.
          await client.query(
            "UPDATE schema_migrations SET checksum = $2 WHERE name = $1",
            [name, checksum]
          );
          continue;
        }
        if (appliedChecksum !== checksum) {
          throw new Error(
            `migration ${name} changed after it was applied (checksum mismatch) — add a new migration instead of editing this one`
          );
        }
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)",
          [name, checksum]
        );
        await client.query("COMMIT");
        newlyApplied.push(name);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
    return newlyApplied;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
    client.release();
  }
}
