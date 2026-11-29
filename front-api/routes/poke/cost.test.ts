import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { honoApp } from "@front-api/app";
import { describe, expect, it } from "vitest";

/**
 * The poke Cost & Architecture surface (spec #505): workspace-independent,
 * super-user only. The heavy payload behaviour is covered by the workspace
 * route test (same `getCostDashboard`); what matters here is the gate and
 * that the payload builds for a super-user.
 */

function costUrl(query = "") {
  return `/api/poke/cost${query}`;
}

function collectUrl() {
  return "/api/poke/cost/collect";
}

describe("/api/poke/cost", () => {
  it("answers a super-user with the global dashboard payload", async () => {
    await createPrivateApiMockRequest({ isSuperUser: true });

    const response = await honoApp.request(costUrl("?days=30"));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.period.days).toBe(30);
    // Workspace-independent: no workspace scoping anywhere in the payload.
    expect(body.platforms.length).toBeGreaterThan(0);
    expect(body.collector.latestRun).toBeNull();
  });

  it("rejects a non-super-user", async () => {
    await createPrivateApiMockRequest({ role: "admin" });

    const response = await honoApp.request(costUrl());

    expect(response.status).toBe(401);
  });

  it("rejects an unauthenticated request", async () => {
    const response = await honoApp.request(costUrl());

    expect(response.status).toBe(401);
  });

  it("refuses a period length it does not offer", async () => {
    await createPrivateApiMockRequest({ isSuperUser: true });

    expect((await honoApp.request(costUrl("?days=7"))).status).toBe(400);
  });
});

describe("/api/poke/cost/collect", () => {
  it("rejects a non-super-user", async () => {
    await createPrivateApiMockRequest({ role: "admin" });

    expect(
      (await honoApp.request(collectUrl(), { method: "POST" })).status
    ).toBe(401);
  });
});
