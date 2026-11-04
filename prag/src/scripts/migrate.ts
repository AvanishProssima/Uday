import { runMigrations } from "../db/migrate.js";
import { closePool, getPool } from "../db/pool.js";
import { appLogger } from "../logger.js";

async function main(): Promise<void> {
  const log = appLogger();
  const applied = await runMigrations(getPool());
  if (applied.length === 0) {
    log.info("migrations: database is up to date");
  } else {
    log.info({ applied }, "migrations applied");
  }
  await closePool();
}

void main();
