import { execFileSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { QueryTypes } from "sequelize";
import type { Sequelize } from "sequelize";
import type { MigrationParams } from "umzug";
import { Umzug } from "umzug";

const PHASES = ["pre-deploy", "post-deploy"] as const;
type Phase = (typeof PHASES)[number];
type Command =
  | Phase
  | "status"
  | "check"
  | "check-pre-deploy"
  | "check-post-deploy"
  | "mark-pre-deploy"
  | "mark-post-deploy";

export interface MigrationLogger {
  debug: (obj: Record<string, unknown>, msg?: string) => void;
  info: (obj: Record<string, unknown>, msg?: string) => void;
  warn: (obj: Record<string, unknown>, msg?: string) => void;
  error: (obj: Record<string, unknown>, msg?: string) => void;
}

async function ensureSchemaMigrationsTable(
  sequelize: Sequelize
): Promise<void> {
  // biome-ignore lint/plugin/noRawSql: migration runner bootstraps its own table.
  await sequelize.query(
    `CREATE TABLE IF NOT EXISTS "schema_migrations" (
      "name"       VARCHAR(255) PRIMARY KEY,
      "phase"      VARCHAR(20)  NOT NULL,
      "applied_at" TIMESTAMP    NOT NULL DEFAULT NOW(),
      UNIQUE ("name", "phase")
    )`
  );
}

// libpq connection parameters that map to a dedicated environment variable.
// A URI query parameter outside this set fails loudly instead of being
// silently dropped: dropping one could quietly change connection semantics.
const LIBPQ_ENV_FOR_QUERY_PARAM: Record<string, string> = {
  application_name: "PGAPPNAME",
  connect_timeout: "PGCONNECT_TIMEOUT",
  options: "PGOPTIONS",
  sslcert: "PGSSLCERT",
  sslkey: "PGSSLKEY",
  sslmode: "PGSSLMODE",
  sslpassword: "PGSSLPASSWORD",
  sslrootcert: "PGSSLROOTCERT",
};

// Hostname shapes that provably survive the URL -> PGHOST transfer unchanged.
// Production DSNs are single DNS names (RDS endpoints); anything else
// (multi-host lists, IPv6 literals, unix sockets) must be wired deliberately.
const PGHOST_DNS_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * Translate a postgres/postgresql connection URI into libpq environment
 * variables (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE plus mapped query
 * parameters).
 *
 * The migration runner must never put the URI on a psql command line: when
 * the child fails, Node embeds the full child argv in the thrown Error's
 * message, and that message is logged (on ECS, straight into CloudWatch) —
 * the DB password leaked exactly this way once before, on the C1 cutover.
 * Handing the connection to psql through its environment keeps it off argv
 * and out of every error message Node builds from argv.
 *
 * Fail-closed by design: unparseable URIs, non-postgres schemes, unmapped
 * query parameters, and unsupported host shapes all throw rather than guess.
 * Exported for the redaction regression tests.
 */
export function libpqEnvironmentFromUri(uri: string): Record<string, string> {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error(
      "database URI is not a parseable URL — refusing to hand it to psql"
    );
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `database URI scheme must be postgres:// or postgresql:// (got '${parsed.protocol.replace(":", "")}')`
    );
  }
  const env: Record<string, string> = {};
  if (parsed.username) {
    env.PGUSER = decodeURIComponent(parsed.username);
  }
  if (parsed.password) {
    env.PGPASSWORD = decodeURIComponent(parsed.password);
  }
  if (parsed.hostname) {
    if (!PGHOST_DNS_NAME.test(parsed.hostname)) {
      throw new Error(
        "database URI host is not a plain DNS name — multi-host, IPv6, or unix-socket DSNs need an explicit PGHOST mapping before they can run here"
      );
    }
    env.PGHOST = parsed.hostname;
  }
  if (parsed.port) {
    env.PGPORT = parsed.port;
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (database) {
    env.PGDATABASE = database;
  }
  for (const [param, value] of parsed.searchParams) {
    const envName = LIBPQ_ENV_FOR_QUERY_PARAM[param];
    if (!envName) {
      throw new Error(
        `database URI query parameter '${param}' has no libpq environment mapping — refusing to drop it silently; add it to LIBPQ_ENV_FOR_QUERY_PARAM if it is intentional`
      );
    }
    env[envName] = value;
  }
  return env;
}

/** Replace every occurrence of the given connection URIs in `text`. */
export function redactConnectionUris(text: string, uris: string[]): string {
  let redacted = text;
  for (const uri of uris) {
    if (uri.length > 0) {
      redacted = redacted.split(uri).join("<database URI redacted>");
    }
  }
  return redacted;
}

function isErrorWithStatus(error: unknown): error is { status: unknown } {
  return typeof error === "object" && error !== null && "status" in error;
}

function childExitStatus(error: unknown): string {
  if (isErrorWithStatus(error) && typeof error.status === "number") {
    return String(error.status);
  }
  return "unknown";
}

/**
 * Run one migration file through psql, with the connection taken entirely
 * from the child environment (see `libpqEnvironmentFromUri`). The argv is
 * URI-free by construction, and the error rethrown on failure is rebuilt
 * from the exit status alone: the raw execFileSync error message embeds the
 * full child argv, so it must never propagate to a logger as-is. Exported
 * for the redaction regression tests.
 */
export function execPsqlFile(
  filePath: string,
  getDatabaseURI: () => string
): void {
  const databaseUri = getDatabaseURI();
  const childEnv = {
    ...process.env,
    ...libpqEnvironmentFromUri(databaseUri),
  };
  try {
    execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-f", filePath], {
      stdio: "inherit",
      env: childEnv,
    });
  } catch (error) {
    throw new Error(
      redactConnectionUris(
        `psql failed applying ${filePath} (exit code ${childExitStatus(error)}); ` +
          `the SQL-level error is in the psql output above — the database URI ` +
          `traveled via the child environment and is redacted from this message`,
        [databaseUri]
      )
    );
  }
}

class PhasedSequelizeStorage {
  constructor(
    private readonly sequelize: Sequelize,
    private readonly phase: Phase
  ) {}

  async logMigration({ name }: { name: string }): Promise<void> {
    // biome-ignore lint/plugin/noRawSql: schema_migrations is the migration runner's own ledger.
    await this.sequelize.query(
      `INSERT INTO "schema_migrations" ("name", "phase") VALUES (:name, :phase)`,
      {
        replacements: { name, phase: this.phase },
        type: QueryTypes.INSERT,
      }
    );
  }

  async unlogMigration(_: { name: string }): Promise<void> {
    throw new Error("Rolling back migrations is not supported.");
  }

  async executed(): Promise<string[]> {
    // biome-ignore lint/plugin/noRawSql: schema_migrations is the migration runner's own ledger.
    const rows = await this.sequelize.query<{ name: string }>(
      `SELECT "name" FROM "schema_migrations" WHERE "phase" = :phase ORDER BY "name"`,
      {
        replacements: { phase: this.phase },
        type: QueryTypes.SELECT,
      }
    );
    return rows.map((r) => r.name);
  }
}

function createUmzug(
  sequelize: Sequelize,
  getDatabaseURI: () => string,
  logger: MigrationLogger,
  phase: Phase
) {
  return new Umzug({
    migrations: {
      glob: `migrations/${phase}/*.sql`,
      resolve: ({ name, path: filePath }: MigrationParams<unknown>) => ({
        // Prefix with phase so pre- and post-deploy migrations never collide on
        // a same filename.
        name: `${phase}/${name}`,
        up: async () => {
          if (!filePath) {
            throw new Error(`Missing path for migration ${name}.`);
          }
          // Use psql -f so the file runs in a single direct PostgreSQL session,
          // bypassing pgbouncer. This is required because pg-schema-diff emits
          // files that mix SET SESSION, regular DDL, and CREATE/DROP INDEX
          // CONCURRENTLY — the latter two require autocommit, which pgbouncer's
          // transaction-pooling mode would break if we used a library client.
          try {
            execFileSync("psql", ["--version"], { stdio: "pipe" });
          } catch {
            throw new Error(
              "psql is not available — install the PostgreSQL client tools."
            );
          }
          execPsqlFile(filePath, getDatabaseURI);
        },
        // Down migrations are intentionally not supported. The expand/contract
        // pattern means rolling back a schema change is a new forward migration.
        down: async () => {
          throw new Error("Down migrations are not supported.");
        },
      }),
    },
    context: sequelize.getQueryInterface(),
    storage: new PhasedSequelizeStorage(sequelize, phase),
    logger: {
      debug: (msg: unknown) => logger.debug(msg as Record<string, unknown>),
      info: (msg: unknown) => logger.info(msg as Record<string, unknown>),
      warn: (msg: unknown) => logger.warn(msg as Record<string, unknown>),
      error: (msg: unknown) => logger.error(msg as Record<string, unknown>),
    },
  });
}

// Dump the name and full SQL of every migration that was just applied to
// stdout. This lets the run-migrations.sh operator copy-paste exactly what ran
// into #engineering_papertrail.
function printAppliedMigrationSql(applied: readonly { name: string }[]): void {
  const sep = "=".repeat(72);
  for (const { name } of applied) {
    // `name` is prefixed with the phase (e.g. "pre-deploy/2024..._foo.sql"),
    // and files live under `migrations/<phase>/`, so `migrations/<name>`
    // resolves to the migration file relative to the component directory.
    const filePath = `migrations/${name}`;
    process.stdout.write(`\n${sep}\n${name}\n${sep}\n`);
    if (existsSync(filePath)) {
      const sql = readFileSync(filePath, "utf8");
      process.stdout.write(sql.endsWith("\n") ? sql : `${sql}\n`);
    } else {
      process.stdout.write(`(migration file not found: ${filePath})\n`);
    }
  }
  process.stdout.write(`${sep}\n`);
}

async function runUp(
  sequelize: Sequelize,
  getDatabaseURI: () => string,
  logger: MigrationLogger,
  phase: Phase
): Promise<void> {
  const umzug = createUmzug(sequelize, getDatabaseURI, logger, phase);
  const applied = await umzug.up();
  if (applied.length === 0) {
    logger.info({ phase }, "No pending migrations.");
    return;
  }
  logger.info(
    { phase, count: applied.length, names: applied.map((m) => m.name) },
    "Migrations applied."
  );
  printAppliedMigrationSql(applied);
}

async function runStatus(
  sequelize: Sequelize,
  getDatabaseURI: () => string,
  logger: MigrationLogger
): Promise<void> {
  for (const phase of PHASES) {
    const pending = await createUmzug(
      sequelize,
      getDatabaseURI,
      logger,
      phase
    ).pending();
    logger.info(
      { phase, count: pending.length, names: pending.map((m) => m.name) },
      "Pending migrations."
    );
  }
}

async function runCheckPhase(
  sequelize: Sequelize,
  getDatabaseURI: () => string,
  logger: MigrationLogger,
  phase: Phase
): Promise<void> {
  const dir = `migrations/${phase}`;
  if (!existsSync(dir)) {
    logger.error(
      { phase, dir, cwd: process.cwd() },
      "Migrations directory missing — refusing to pass check."
    );
    process.exit(1);
  }
  const pending = await createUmzug(
    sequelize,
    getDatabaseURI,
    logger,
    phase
  ).pending();
  if (pending.length > 0) {
    logger.error(
      { phase, count: pending.length, names: pending.map((m) => m.name) },
      "Pending migrations found — deploy blocked."
    );
    process.exit(1);
  }
  logger.info({ phase }, "All migrations applied.");
}

async function runMark(
  sequelize: Sequelize,
  logger: MigrationLogger,
  phase: Phase,
  name: string
): Promise<void> {
  const filename = name.endsWith(".sql") ? name : `${name}.sql`;
  const filePath = `migrations/${phase}/${filename}`;

  if (!existsSync(filePath)) {
    logger.error(
      { phase, name: filename, filePath },
      "Migration file not found."
    );
    process.exit(1);
  }

  const storage = new PhasedSequelizeStorage(sequelize, phase);
  const storedName = `${phase}/${filename}`;

  const executed = await storage.executed();
  if (executed.includes(storedName)) {
    logger.info(
      { phase, name: storedName },
      "Migration already marked as applied."
    );
    return;
  }

  await storage.logMigration({ name: storedName });
  logger.info(
    { phase, name: storedName },
    "Migration marked as applied without running."
  );
}

function assertNever(x: never): never {
  throw new Error(`Unexpected migration command: ${JSON.stringify(x)}`);
}

export async function runMigrations({
  sequelize,
  getDatabaseURI,
  logger,
  command,
  name,
}: {
  sequelize: Sequelize;
  getDatabaseURI: () => string;
  logger: MigrationLogger;
  command: string;
  name?: string;
}): Promise<void> {
  await ensureSchemaMigrationsTable(sequelize);

  const typedCommand = command as Command;
  switch (typedCommand) {
    case "pre-deploy":
    case "post-deploy":
      await runUp(sequelize, getDatabaseURI, logger, typedCommand);
      break;
    case "status":
      await runStatus(sequelize, getDatabaseURI, logger);
      break;
    case "check":
      await Promise.all([
        runCheckPhase(sequelize, getDatabaseURI, logger, "pre-deploy"),
        runCheckPhase(sequelize, getDatabaseURI, logger, "post-deploy"),
      ]);
      break;
    case "check-pre-deploy":
      await runCheckPhase(sequelize, getDatabaseURI, logger, "pre-deploy");
      break;
    case "check-post-deploy":
      await runCheckPhase(sequelize, getDatabaseURI, logger, "post-deploy");
      break;
    case "mark-pre-deploy":
    case "mark-post-deploy": {
      if (!name) {
        logger.error({}, "--name is required for mark commands.");
        process.exit(1);
      }
      const markPhase =
        typedCommand === "mark-pre-deploy" ? "pre-deploy" : "post-deploy";
      await runMark(sequelize, logger, markPhase, name);
      break;
    }
    default:
      assertNever(typedCommand);
  }
}
