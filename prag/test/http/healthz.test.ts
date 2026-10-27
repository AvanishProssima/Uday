import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { buildApp } from "../../src/http/app.js";
import { loadConfig } from "../../src/config.js";

const HealthzBodySchema = z.object({
  status: z.literal("ok"),
  app: z.literal("prag"),
  version: z.string().min(1),
});

const app = buildApp(loadConfig({ NODE_ENV: "test" }));

afterAll(async () => {
  await app.close();
});

describe("GET /healthz", () => {
  it("returns 200 with app metadata", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    const body = HealthzBodySchema.parse(res.json());
    expect(body.status).toBe("ok");
    expect(body.version.length).toBeGreaterThan(0);
  });
});
