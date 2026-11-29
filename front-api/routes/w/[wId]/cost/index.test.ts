import { Authenticator } from "@app/lib/auth";
import { CostResource } from "@app/lib/resources/cost_resource";
import { FeatureFlagResource } from "@app/lib/resources/feature_flag_resource";
import { RunResource } from "@app/lib/resources/run_resource";
import { generateRandomModelSId } from "@app/lib/resources/string_ids_server";
import { CostCollectorLaunchError } from "@app/temporal/cost_collector/client";
import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG } from "@app/types/assistant/models/anthropic";
import { Err, Ok } from "@app/types/shared/result";
import type { WorkspaceType } from "@app/types/user";
import { honoApp } from "@front-api/app";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Cost & Architecture routes (spec #505). The payload is the platform's
 * own bill, so the tests are mostly about who may see it: workspace admins,
 * and only in a workspace holding the operator feature flag. Everything
 * behind the Temporal launch is faked at the launch seam.
 */

const launchMock = vi.hoisted(() => vi.fn());

vi.mock(
  import("@app/temporal/cost_collector/client"),
  async (importOriginal) => {
    const mod =
      await importOriginal<
        typeof import("@app/temporal/cost_collector/client")
      >();
    return { ...mod, launchCostCollectorWorkflow: launchMock };
  }
);

const UDAY = "372303522230";
const OTHER = "266735844563";
// Facts are seeded through today, so the period ends today: the model usage
// the test records "now" then falls inside it.
const LATEST_DATA_DAY = new Date().toISOString().slice(0, 10);

function dashboardUrl(wId: string, query = "") {
  return `/api/w/${wId}/cost${query}`;
}

function collectUrl(wId: string) {
  return `/api/w/${wId}/cost/collect`;
}

function manualEntriesUrl(wId: string, query = "") {
  return `/api/w/${wId}/cost/manual-entries${query}`;
}

/** A workspace whose admin may see the dashboard. */
async function adminWithFlag(role: "admin" | "user" | "builder" = "admin") {
  const workspace = await WorkspaceFactory.basic();
  await FeatureFlagResource.enable(workspace, "cost_dashboard");
  const { workspace: owner } = await createPrivateApiMockRequest({
    method: "GET",
    role,
    workspace,
  });
  return owner;
}

function putBody(overrides: Record<string, unknown> = {}) {
  return {
    platform: "hostinger",
    month: "2026-11-01",
    amountUsd: 12.5,
    originalAmount: 999,
    originalCurrency: "INR",
    note: "single-site plan",
    ...overrides,
  };
}

const putInit = (body: unknown): RequestInit => ({
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

async function seedCollectedData(workspace: WorkspaceType): Promise<void> {
  const day = LATEST_DATA_DAY;
  const fact = (
    linkedAccount: string,
    service: string,
    usageType: string,
    recordType: string,
    amountMicroUsd: number
  ) => ({
    day,
    linkedAccount,
    service,
    usageType,
    recordType,
    amountMicroUsd,
    usageQuantity: 1,
    usageUnit: "Hrs",
    estimated: false,
  });

  await CostResource.upsertAwsFacts([
    fact(UDAY, "", "", "Usage", 65_000_000),
    fact(UDAY, "", "", "Credit", -65_000_000),
    fact(OTHER, "", "", "Usage", 40_000_000),
    fact(OTHER, "", "", "Credit", 0),
    fact(
      UDAY,
      "Amazon Elastic Container Service",
      "APS2-Fargate-vCPU-Hours:perCPU",
      "Usage",
      60_000_000
    ),
    fact(
      UDAY,
      "Amazon Bedrock",
      "APS2-deepseek.v3.2-input-tokens",
      "Usage",
      5_000_000
    ),
    fact(
      OTHER,
      "Amazon Relational Database Service",
      "APS2-InstanceUsage:db.m7g.large",
      "Usage",
      40_000_000
    ),
  ]);
  await CostResource.replaceSnapshots(LATEST_DATA_DAY, "account", [
    {
      key: UDAY,
      payload: {
        description: "Prossima-org-management",
        isCurrentAccount: true,
      },
    },
    {
      key: OTHER,
      payload: {
        description: "Ashish Pratap Singh",
        isCurrentAccount: false,
      },
    },
  ]);
  const runId = await CostResource.startCollectionRun({
    trigger: "schedule",
  });
  await CostResource.finishCollectionRun({
    id: runId,
    status: "success",
    sources: [{ id: "cost_explorer", status: "success", durationMs: 900 }],
  });
}

/** Real model usage, recorded the way the product records it. */
async function seedModelUsage(
  workspace: WorkspaceType,
  promptTokens: number
): Promise<void> {
  const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);
  const run = await RunResource.makeNew({
    appId: null,
    udayRunId: generateRandomModelSId(),
    runType: "deploy",
    useWorkspaceCredentials: false,
    workspaceId: auth.getNonNullableWorkspace().id,
  });
  await run.recordTokenUsage(
    auth,
    {
      inputTokens: promptTokens,
      totalOutputTokens: 20,
      totalTokens: promptTokens + 20,
    },
    CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG.modelId
  );
}

beforeEach(() => {
  launchMock.mockReset();
});

describe("GET /api/w/:wId/cost", () => {
  it("refuses a workspace member", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "GET",
      role: "user",
    });

    const response = await honoApp.request(dashboardUrl(workspace.sId));

    expect(response.status).toBe(403);
  });

  it("refuses a builder", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "GET",
      role: "builder",
    });

    expect((await honoApp.request(dashboardUrl(workspace.sId))).status).toBe(
      403
    );
  });

  it("refuses an admin whose workspace does not hold the operator flag", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "GET",
      role: "admin",
    });

    const response = await honoApp.request(dashboardUrl(workspace.sId));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { type: "feature_flag_not_found" },
    });
  });

  it("answers an admin of a workspace holding the flag", async () => {
    const owner = await adminWithFlag();

    const response = await honoApp.request(dashboardUrl(owner.sId));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.period.days).toBe(30);
    expect(body.collector).toEqual({ latestRun: null, isStale: true });
    expect(body.alerts).toEqual([
      expect.objectContaining({ id: "collector-never-ran", severity: "info" }),
    ]);
    // Nothing collected: every platform is listed, and none pretends to be free.
    expect(body.platforms).toHaveLength(12);
    expect(
      body.platforms.filter(
        (platform: { id: string }) => platform.id === "aws"
      )[0]
    ).toMatchObject({ status: "measured", periodMicroUsd: 0 });
    expect(
      body.platforms.find(
        (platform: { id: string }) => platform.id === "firecrawl"
      )
    ).toMatchObject({ status: "not_connected", periodMicroUsd: null });
    expect(
      body.platforms.find(
        (platform: { id: string }) => platform.id === "hostinger"
      )
    ).toMatchObject({ status: "manual", monthMicroUsd: null });
    expect(body.architecture.isInventoryAvailable).toBe(false);
    expect(body.workspaces).toEqual([]);
  });

  it("refuses a period length it does not offer", async () => {
    const owner = await adminWithFlag();

    expect(
      (await honoApp.request(dashboardUrl(owner.sId, "?days=7"))).status
    ).toBe(400);
    expect(
      (await honoApp.request(dashboardUrl(owner.sId, "?days=abc"))).status
    ).toBe(400);
    expect(
      (await honoApp.request(dashboardUrl(owner.sId, "?days=90"))).status
    ).toBe(200);
  });

  it("reports the collected spend, with the account the platform runs in told apart", async () => {
    const owner = await adminWithFlag();
    await seedCollectedData(owner);

    const response = await honoApp.request(dashboardUrl(owner.sId));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.latestDataDay).toBe(LATEST_DATA_DAY);
    expect(body.period.endDay).toBe(LATEST_DATA_DAY);
    expect(body.currentAccountId).toBe(UDAY);

    expect(body.overview.totals).toEqual({
      usageMicroUsd: 105_000_000,
      creditMicroUsd: -65_000_000,
      taxMicroUsd: 0,
      refundMicroUsd: 0,
      otherMicroUsd: 0,
      netMicroUsd: 40_000_000,
    });
    expect(body.overview.totalsByAccount).toEqual([
      expect.objectContaining({
        accountId: UDAY,
        isCurrentAccount: true,
        usageMicroUsd: 65_000_000,
        netMicroUsd: 0,
      }),
      expect.objectContaining({
        accountId: OTHER,
        isCurrentAccount: false,
        usageMicroUsd: 40_000_000,
        netMicroUsd: 40_000_000,
      }),
    ]);
    expect(
      body.overview.services.map(
        (service: { service: string; usageMicroUsd: number }) => [
          service.service,
          service.usageMicroUsd,
        ]
      )
    ).toEqual([
      ["Amazon Elastic Container Service", 60_000_000],
      ["Amazon Relational Database Service", 40_000_000],
      ["Amazon Bedrock", 5_000_000],
    ]);

    // The AWS platform row: the period for both accounts, with Uday's own part.
    expect(
      body.platforms.find((platform: { id: string }) => platform.id === "aws")
    ).toMatchObject({
      status: "measured",
      periodMicroUsd: 105_000_000,
      monthMicroUsd: 105_000_000,
      // Uday's own 65 (Fargate + Bedrock) and the other account's 40.
      details: {
        udayUsageMicroUsd: 65_000_000,
        otherAccountsUsageMicroUsd: 40_000_000,
      },
    });

    expect(body.collector.latestRun).toMatchObject({
      status: "success",
      trigger: "schedule",
      sources: [{ id: "cost_explorer", status: "success" }],
    });
    expect(body.collector.isStale).toBe(false);
    // Nothing wrong with the data itself: the only alert is the spend that
    // cannot be placed on a node without a live inventory.
    expect(body.alerts.map((alert: { id: string }) => alert.id)).toEqual([
      "drift-unmapped-spend",
    ]);
  });

  it("maps spend onto the architecture nodes and says what it could not place", async () => {
    const owner = await adminWithFlag();
    await seedCollectedData(owner);

    const body = await (await honoApp.request(dashboardUrl(owner.sId))).json();

    const node = (nodeId: string) =>
      body.architecture.nodes.find(
        (candidate: { id: string }) => candidate.id === nodeId
      );

    // Without a live inventory there is nothing to split Fargate by.
    expect(body.architecture.fargate).toMatchObject({
      poolMicroUsd: 60_000_000,
      allocatedServiceCount: 0,
    });
    expect(node("bedrock")).toMatchObject({
      usageMicroUsd: 5_000_000,
      isEstimatedCost: false,
      state: "unknown",
    });
    expect(node("front-api")).toMatchObject({ usageMicroUsd: null });
    expect(body.architecture.mappedUsageMicroUsd).toBe(5_000_000);
    expect(body.architecture.unmappedUsageMicroUsd).toBe(60_000_000);
    expect(body.alerts).toEqual([
      expect.objectContaining({ id: "drift-unmapped-spend" }),
    ]);
  });

  it("attributes model spend per workspace, with shared infrastructure apportioned apart", async () => {
    const owner = await adminWithFlag();
    await seedCollectedData(owner);
    await seedModelUsage(owner, 1000);

    const body = await (await honoApp.request(dashboardUrl(owner.sId))).json();

    expect(body.workspaces).toHaveLength(1);
    const [workspace] = body.workspaces;
    expect(workspace).toMatchObject({
      workspaceId: owner.sId,
      workspaceName: owner.name,
      promptTokens: 1000,
      runCount: 1,
    });
    // Recorded at list price by the product itself.
    expect(workspace.directMicroUsd).toBeGreaterThan(0);
    expect(workspace.models).toEqual([
      expect.objectContaining({
        providerId: CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG.providerId,
        modelId: CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG.modelId,
        costMicroUsd: workspace.directMicroUsd,
      }),
    ]);
    // Uday's usage (65) minus what Bedrock already bills for these models
    // (5): the whole pool goes to the only workspace there is.
    expect(workspace.allocatedMicroUsd).toBe(60_000_000);

    expect(
      body.platforms.find((platform: { id: string }) => platform.id === "llm")
    ).toMatchObject({
      status: "measured",
      periodMicroUsd: workspace.directMicroUsd,
      countsTowardTotal: false,
    });
  });
});

describe("POST /api/w/:wId/cost/collect", () => {
  it("refuses a member", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "user",
    });

    expect(
      (await honoApp.request(collectUrl(workspace.sId), { method: "POST" }))
        .status
    ).toBe(403);
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("refuses an admin whose workspace does not hold the operator flag", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    expect(
      (await honoApp.request(collectUrl(workspace.sId), { method: "POST" }))
        .status
    ).toBe(403);
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("starts a collection and returns as soon as it is accepted", async () => {
    const owner = await adminWithFlag();
    launchMock.mockResolvedValueOnce(new Ok(undefined));

    const response = await honoApp.request(collectUrl(owner.sId), {
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ started: true });
    expect(launchMock).toHaveBeenCalledTimes(1);
  });

  it("answers 409 when a collection is already running", async () => {
    const owner = await adminWithFlag();
    launchMock.mockResolvedValueOnce(
      new Err(new CostCollectorLaunchError("already_running"))
    );

    const response = await honoApp.request(collectUrl(owner.sId), {
      method: "POST",
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { type: "invalid_request_error" },
    });
  });

  it("answers 500 when the collection could not be started", async () => {
    const owner = await adminWithFlag();
    launchMock.mockResolvedValueOnce(
      new Err(
        new CostCollectorLaunchError("launch_failed", {
          cause: new Error("Temporal is unreachable"),
        })
      )
    );

    const response = await honoApp.request(collectUrl(owner.sId), {
      method: "POST",
    });

    expect(response.status).toBe(500);
  });
});

describe("PUT /api/w/:wId/cost/manual-entries", () => {
  it("refuses a member", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "PUT",
      role: "user",
    });

    expect(
      (
        await honoApp.request(
          manualEntriesUrl(workspace.sId),
          putInit(putBody())
        )
      ).status
    ).toBe(403);
    expect(await CostResource.listManualEntries()).toEqual([]);
  });

  it("refuses an admin whose workspace does not hold the operator flag", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "PUT",
      role: "admin",
    });

    expect(
      (
        await honoApp.request(
          manualEntriesUrl(workspace.sId),
          putInit(putBody())
        )
      ).status
    ).toBe(403);
    expect(await CostResource.listManualEntries()).toEqual([]);
  });

  it("saves an amount for a manual platform, in whole micro-USD, and the dashboard shows it", async () => {
    const owner = await adminWithFlag();
    await seedCollectedData(owner);

    const response = await honoApp.request(
      manualEntriesUrl(owner.sId),
      putInit(putBody())
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      entry: {
        platform: "hostinger",
        month: "2026-11-01",
        amountMicroUsd: 12_500_000,
        originalAmount: 999,
        originalCurrency: "INR",
        note: "single-site plan",
      },
    });

    const body = await (await honoApp.request(dashboardUrl(owner.sId))).json();
    expect(
      body.platforms.find(
        (platform: { id: string }) => platform.id === "hostinger"
      )
    ).toMatchObject({
      status: "manual",
      monthMicroUsd: 12_500_000,
      details: { entered: true, originalCurrency: "INR" },
    });
  });

  it("rounds any day of a month down to the month's first day and replaces on re-save", async () => {
    const owner = await adminWithFlag();

    await honoApp.request(
      manualEntriesUrl(owner.sId),
      putInit(putBody({ month: "2026-11-17" }))
    );
    await honoApp.request(
      manualEntriesUrl(owner.sId),
      putInit(putBody({ month: "2026-11-30", amountUsd: 20 }))
    );

    const entries = await CostResource.listManualEntries();
    expect(entries).toEqual([
      expect.objectContaining({
        month: "2026-11-01",
        amountMicroUsd: 20_000_000,
      }),
    ]);
  });

  it.each([
    ["a platform that does not exist", { platform: "not-a-platform" }],
    ["a platform that is measured, not entered", { platform: "aws" }],
    ["a month that is not a date", { month: "November" }],
    ["a month that is not a real day", { month: "2026-02-30" }],
    ["a negative amount", { amountUsd: -1 }],
    ["an amount that is not a number", { amountUsd: "12" }],
    ["a currency that is not three letters", { originalCurrency: "rupees" }],
  ])("refuses %s", async (_label, overrides) => {
    const owner = await adminWithFlag();

    const response = await honoApp.request(
      manualEntriesUrl(owner.sId),
      putInit(putBody(overrides))
    );

    expect(response.status).toBe(400);
    expect(await CostResource.listManualEntries()).toEqual([]);
  });
});

describe("DELETE /api/w/:wId/cost/manual-entries", () => {
  it("refuses a member", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "DELETE",
      role: "user",
    });

    expect(
      (
        await honoApp.request(
          manualEntriesUrl(
            workspace.sId,
            "?platform=hostinger&month=2026-11-01"
          ),
          { method: "DELETE" }
        )
      ).status
    ).toBe(403);
  });

  it("refuses an admin whose workspace does not hold the operator flag", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "DELETE",
      role: "admin",
    });

    expect(
      (
        await honoApp.request(
          manualEntriesUrl(
            workspace.sId,
            "?platform=hostinger&month=2026-11-01"
          ),
          { method: "DELETE" }
        )
      ).status
    ).toBe(403);
  });

  it("removes the amount and says honestly when there was none", async () => {
    const owner = await adminWithFlag();
    await honoApp.request(manualEntriesUrl(owner.sId), putInit(putBody()));
    const query = "?platform=hostinger&month=2026-11-01";

    const removed = await honoApp.request(manualEntriesUrl(owner.sId, query), {
      method: "DELETE",
    });
    expect(await removed.json()).toEqual({ deleted: true });
    expect(await CostResource.listManualEntries()).toEqual([]);

    const again = await honoApp.request(manualEntriesUrl(owner.sId, query), {
      method: "DELETE",
    });
    expect(await again.json()).toEqual({ deleted: false });
  });

  it("refuses to remove an amount for a platform that is measured", async () => {
    const owner = await adminWithFlag();

    const response = await honoApp.request(
      manualEntriesUrl(owner.sId, "?platform=aws&month=2026-11-01"),
      { method: "DELETE" }
    );

    expect(response.status).toBe(400);
  });

  it("refuses a request missing its parameters", async () => {
    const owner = await adminWithFlag();

    expect(
      (await honoApp.request(manualEntriesUrl(owner.sId), { method: "DELETE" }))
        .status
    ).toBe(400);
  });
});
