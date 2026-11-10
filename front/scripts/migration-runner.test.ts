import { normalizeError } from "@app/types/shared/utils/error_utils";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  execPsqlFile,
  libpqEnvironmentFromUri,
  redactConnectionUris,
} from "../../scripts/db/migration-runner";

// D4 review (PR #125): the migration runner used to pass the full database
// URI as a psql argv value; Node embeds the child argv in the Error thrown
// when psql fails, and that message is logged (CloudWatch on ECS) — the
// production DB password leaked exactly this way once before (C1 cutover).
// These tests pin the fix: the connection travels via libpq child-env
// variables, argv is URI-free, and every error surface is sentinel-free.
const SENTINEL = "SENTINEL_PASSWORD_MUST_NOT_LEAK";

describe("libpqEnvironmentFromUri", () => {
  it("maps user/password/host/port/database to PG* variables", () => {
    const env = libpqEnvironmentFromUri(
      `postgresql://proxima_user:${encodeURIComponent("p@ss w0rd%25")}@db.example.com:5432/uday_front`
    );
    expect(env).toEqual({
      PGUSER: "proxima_user",
      PGPASSWORD: "p@ss w0rd%25",
      PGHOST: "db.example.com",
      PGPORT: "5432",
      PGDATABASE: "uday_front",
    });
  });

  it("maps known libpq query parameters and refuses unknown ones", () => {
    const env = libpqEnvironmentFromUri(
      "postgres://u:p@h:5432/d?sslmode=require&application_name=migrate"
    );
    expect(env.PGSSLMODE).toBe("require");
    expect(env.PGAPPNAME).toBe("migrate");

    expect(() =>
      libpqEnvironmentFromUri("postgres://u:p@h:5432/d?made_up_param=1")
    ).toThrow(/made_up_param.*no libpq environment mapping/);
  });

  it("refuses non-postgres schemes, unparseable URIs, and non-DNS hosts", () => {
    expect(() => libpqEnvironmentFromUri("mysql://u:p@h/db")).toThrow(
      /scheme must be postgres/
    );
    expect(() => libpqEnvironmentFromUri("not a uri at all")).toThrow(
      /not a parseable URL/
    );
    expect(() =>
      libpqEnvironmentFromUri("postgres://u:p@h1,h2:5432/db")
    ).toThrow(/not a plain DNS name/);
  });

  it("exposes the password only as the PGPASSWORD value, never as the URI", () => {
    const uri = `postgres://user:${SENTINEL}@db.example.com:5432/uday_front`;
    const env = libpqEnvironmentFromUri(uri);
    for (const [key, value] of Object.entries(env)) {
      expect(key).toMatch(/^PG[A-Z]+$/);
      if (key !== "PGPASSWORD") {
        expect(value).not.toContain(SENTINEL);
      }
    }
    expect(JSON.stringify(env)).not.toContain(uri);
  });
});

describe("execPsqlFile against a fake psql", () => {
  let dir: string;
  let originalPath: string | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "psql-redaction-"));
    originalPath = process.env.PATH;
    // execPsqlFile inherits this process's environment (plus the PG* vars),
    // so the stub resolves through PATH exactly like the real psql would.
    process.env.PATH = `${dir}:${originalPath ?? ""}`;
  });

  afterEach(() => {
    if (originalPath !== undefined) {
      process.env.PATH = originalPath;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function writeFakePsql(body: string): void {
    writeFileSync(join(dir, "psql"), `#!/usr/bin/env bash\n${body}\n`, {
      mode: 0o755,
    });
  }

  it("hands the connection over via PG* env, never via argv", () => {
    const argvFile = join(dir, "argv.txt");
    const envFile = join(dir, "pgenv.txt");
    process.env.FAKE_PSQL_ARGV = argvFile;
    process.env.FAKE_PSQL_ENV = envFile;
    writeFakePsql(
      'printf \'%s\\n\' "$@" > "${FAKE_PSQL_ARGV:?}"\n' +
        "env | grep -E '^PG(HOST|PORT|USER|PASSWORD|DATABASE)=' | sort > \"${FAKE_PSQL_ENV:?}\""
    );

    const uri = `postgres://user:${SENTINEL}@db.example.com:5432/uday_front`;
    execPsqlFile("migrations/pre-deploy/0001_fake.sql", () => uri);

    const argv = readFileSync(argvFile, "utf8");
    expect(argv).toBe(
      "-v\nON_ERROR_STOP=1\n-f\nmigrations/pre-deploy/0001_fake.sql\n"
    );
    expect(argv).not.toContain(SENTINEL);
    expect(argv).not.toContain("postgres://");

    const pgEnv = readFileSync(envFile, "utf8");
    expect(pgEnv).toContain(`PGPASSWORD=${SENTINEL}\n`);
    expect(pgEnv).toContain("PGHOST=db.example.com\n");
    expect(pgEnv).toContain("PGPORT=5432\n");
    expect(pgEnv).toContain("PGUSER=user\n");
    expect(pgEnv).toContain("PGDATABASE=uday_front\n");

    delete process.env.FAKE_PSQL_ARGV;
    delete process.env.FAKE_PSQL_ENV;
  });

  it("rethrows a sanitized error when psql fails (sentinel never in message or stack)", () => {
    writeFakePsql('echo "fake psql: deliberate failure" >&2\nexit 7');

    const uri = `postgres://user:${SENTINEL}@db.example.com:5432/uday_front`;
    let caught: unknown;
    try {
      execPsqlFile("migrations/pre-deploy/0001_fake.sql", () => uri);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const err = normalizeError(caught);
    expect(err.message).toContain("exit code 7");
    expect(err.message).toContain("migrations/pre-deploy/0001_fake.sql");
    expect(err.message).not.toContain(SENTINEL);
    expect(err.message).not.toContain("postgres://");
    // What a logger prints for this error is message + stack — both must
    // stay sentinel-free.
    expect(String(caught)).not.toContain(SENTINEL);
  });
});

describe("redactConnectionUris (belt and braces)", () => {
  it("scrubs leak-shaped execFileSync messages", () => {
    const uri = `postgres://user:${SENTINEL}@db.example.com:5432/uday_front`;
    const leakShapedMessage = `Command failed: psql ${uri} -v ON_ERROR_STOP=1 -f migrations/pre-deploy/x.sql`;
    const redacted = redactConnectionUris(leakShapedMessage, [uri]);
    expect(redacted).not.toContain(SENTINEL);
    expect(redacted).not.toContain(uri);
    expect(redacted).toContain("<database URI redacted>");
  });
});
