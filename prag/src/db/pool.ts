import pg from "pg";

import { getConfig } from "../config.js";
import "./pgtypes.js";

let pool: pg.Pool | null = null;

/** Process-wide Postgres pool. Tests create their own pools; see the harness. */
export function getPool(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: getConfig().databaseUrl });
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = null;
}
