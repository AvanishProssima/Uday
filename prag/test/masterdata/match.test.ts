import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { buildApp } from "../../src/http/app.js";
import { loadConfig } from "../../src/config.js";
import { matchMasterValue } from "../../src/masterdata/match.js";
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

async function seed(table: string, name: string): Promise<void> {
  await db.pool.query(`INSERT INTO ${table} (name) VALUES ($1)`, [name]);
}

describe("matchMasterValue", () => {
  it("matches exactly on the normalized name (case/whitespace-insensitive)", async () => {
    await seed("consignees", "Integral Coach Factory");
    const result = await matchMasterValue(
      db.pool,
      "consignee",
      "  integral   COACH factory "
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk() && result.value.outcome === "matched") {
      expect(result.value.match.name).toBe("Integral Coach Factory");
    } else {
      throw new Error("expected a match");
    }
  });

  it("returns ranked candidates for a partial name (ambiguous)", async () => {
    await seed(
      "inspection_agencies",
      "Research Designs & Standards Organisation"
    );
    await seed("inspection_agencies", "RITES Ltd");
    const result = await matchMasterValue(
      db.pool,
      "inspection_agency",
      "organisation"
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk() && result.value.outcome === "ambiguous") {
      expect(result.value.matches[0]?.name).toContain("Organisation");
    } else {
      throw new Error("expected candidates");
    }
  });

  it("matches a doubled-internal-space query exactly (shared grain)", async () => {
    const result = await matchMasterValue(
      db.pool,
      "consignee",
      "Integral  Coach  Factory"
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk() && result.value.outcome === "matched") {
      expect(result.value.match.id).toBeGreaterThan(0);
    } else {
      throw new Error("expected the doubled-space query to match");
    }
  });

  it("returns a typo as ambiguous instead of missing (fuzzy tier)", async () => {
    const result = await matchMasterValue(
      db.pool,
      "consignee",
      "Intgral Coach Factory"
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk() && result.value.outcome === "ambiguous") {
      expect(result.value.matches[0]?.name).toBe("Integral Coach Factory");
    } else {
      throw new Error("expected the typo to yield a candidate");
    }
  });

  it("reports missing when nothing resembles the query", async () => {
    const result = await matchMasterValue(
      db.pool,
      "machine_category",
      "Underwater RMPU"
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.outcome).toBe("missing");
    }
  });

  it("rejects empty names", async () => {
    const empty = await matchMasterValue(db.pool, "consignee", "   ");
    expect(empty.isErr()).toBe(true);
  });

  it("serves the match endpoint end-to-end", async () => {
    const seeded = await db.pool.query<{ id: number }>(
      "SELECT id FROM machine_categories WHERE name = 'Flat AC RMPU'"
    );
    expect(seeded.rows.length).toBe(1);

    const exact = await app.inject({
      method: "GET",
      path: "/api/master/machine_category/match?name=flat%20ac%20rmpu",
    });
    expect(exact.statusCode).toBe(200);
    const exactBody = exact.json() as { outcome: string; match?: unknown };
    expect(exactBody.outcome).toBe("matched");

    const missing = await app.inject({
      method: "GET",
      path: "/api/master/document_type/match?name=Nonexistent%20Doc",
    });
    expect(missing.statusCode).toBe(200);
    expect((missing.json() as { outcome: string }).outcome).toBe("missing");

    const unknownKind = await app.inject({
      method: "GET",
      path: "/api/master/department/match?name=Stores",
    });
    expect(unknownKind.statusCode).toBe(400);

    const noName = await app.inject({
      method: "GET",
      path: "/api/master/consignee/match",
    });
    expect(noName.statusCode).toBe(400);
  });
});
