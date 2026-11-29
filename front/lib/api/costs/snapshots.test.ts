import type { CostSnapshotWithDayRow } from "@app/lib/resources/cost_resource";
import { describe, expect, it } from "vitest";

import { readCostSnapshots } from "./snapshots";

function row(
  kind: CostSnapshotWithDayRow["kind"],
  key: string,
  payload: Record<string, unknown>,
  day = "2026-11-27"
): CostSnapshotWithDayRow {
  return { kind, key, payload, day };
}

const SERVICE = {
  cluster: "prossima-prod-ecs",
  serviceName: "prossima-prod-front-api",
  status: "ACTIVE",
  desiredCount: 1,
  runningCount: 1,
  pendingCount: 0,
  taskDefinition:
    "arn:aws:ecs:ap-southeast-2:372303522230:task-definition/front-api:33",
  rolloutState: "COMPLETED",
};

describe("readCostSnapshots", () => {
  it("keeps an account row whose description is absent (marker must survive)", () => {
    // The current-account marker is load-bearing: if the collector cannot
    // fetch the identity on a run, it keeps the previous marker — losing it
    // to schema rejection would rewrite every account to isCurrentAccount:
    // false and destroy "Uday account" attribution permanently.
    const snapshots = readCostSnapshots([
      row("account", "372303522230", {
        isCurrentAccount: true,
      }),
    ]);

    expect(snapshots.rejectedRowCount).toBe(0);
    expect(snapshots.accounts).toEqual([
      { accountId: "372303522230", description: null, isCurrentAccount: true },
    ]);
  });

  it("reads each family through its schema", () => {
    const snapshots = readCostSnapshots([
      row("account", "372303522230", {
        description: "Prossima-org-management",
        isCurrentAccount: true,
      }),
      row("account", "266735844563", {
        description: "Ashish Pratap Singh",
        isCurrentAccount: false,
      }),
      row("ecs_service", "prossima-prod-front-api", SERVICE),
      row(
        "task_definition",
        "arn:aws:ecs:ap-southeast-2:372303522230:task-definition/front-api:33",
        {
          taskDefinition:
            "arn:aws:ecs:ap-southeast-2:372303522230:task-definition/front-api:33",
          family: "front-api",
          revision: 33,
          cpuUnits: 1024,
          memoryMb: 2048,
          cpuArchitecture: "X86_64",
          images: ["registry/uday/front-api:latest"],
        }
      ),
      row("alarm", "prossima-prod-front-api-no-running-task", {
        alarmName: "prossima-prod-front-api-no-running-task",
        state: "OK",
        stateReason: null,
        namespace: "AWS/ECS",
        metricName: "LiveTaskCount",
      }),
      row("budget", "prossima-prod-gross-monthly-cost", {
        budgetName: "prossima-prod-gross-monthly-cost",
        timeUnit: "MONTHLY",
        limitMicroUsd: 1_200_000_000,
        actualMicroUsd: 1_147_777_000,
        forecastMicroUsd: 1_260_810_000,
        includesCredit: false,
        periodStart: "2026-11-01",
        periodEnd: null,
      }),
      row("platform", "browserless", {
        platform: "browserless",
        status: "quota_only",
        quota: {
          used: 5882,
          limit: 6000,
          unit: "units",
          periodStart: null,
          periodEnd: null,
        },
        details: { shapeRecognized: true },
        error: null,
        lastSuccessDay: "2026-11-27",
      }),
      row("platform", "e2b", {
        platform: "e2b",
        status: "not_connected",
        quota: null,
        details: {},
        error: null,
        lastSuccessDay: null,
      }),
    ]);

    expect(snapshots.rejectedRowCount).toBe(0);
    expect(snapshots.accounts).toEqual([
      {
        accountId: "372303522230",
        description: "Prossima-org-management",
        isCurrentAccount: true,
      },
      {
        accountId: "266735844563",
        description: "Ashish Pratap Singh",
        isCurrentAccount: false,
      },
    ]);
    expect(snapshots.ecsServices).toEqual([SERVICE]);
    expect(snapshots.taskDefinitions).toHaveLength(1);
    expect(snapshots.inventoryAsOfDay).toBe("2026-11-27");
    expect(snapshots.alarms.map((alarm) => alarm.alarmName)).toEqual([
      "prossima-prod-front-api-no-running-task",
    ]);
    expect(snapshots.alarmsAsOfDay).toBe("2026-11-27");
    expect(snapshots.budgets[0]?.actualMicroUsd).toBe(1_147_777_000);
    expect(snapshots.budgetAsOfDay).toBe("2026-11-27");
    expect(
      snapshots.platforms.map((platform) => [
        platform.platformId,
        platform.status,
      ])
    ).toEqual([
      ["browserless", "quota_only"],
      ["e2b", "not_connected"],
    ]);
  });

  it("skips a row an older collector wrote in a shape it no longer knows, and counts it", () => {
    const snapshots = readCostSnapshots([
      row("alarm", "good", {
        alarmName: "good",
        state: "OK",
        stateReason: null,
        namespace: null,
        metricName: null,
      }),
      // An alarm state this build has never seen.
      row("alarm", "strange", {
        alarmName: "strange",
        state: "PENDING",
        stateReason: null,
        namespace: null,
        metricName: null,
      }),
      // A number where a string belongs.
      row("ecs_service", "broken", { ...SERVICE, serviceName: 42 }),
      row("budget", "missing-limit", { budgetName: "missing-limit" }),
      row("platform", "unknown-state", {
        platform: "unknown-state",
        status: "some_new_state",
        quota: null,
        details: {},
        error: null,
        lastSuccessDay: null,
      }),
    ]);

    expect(snapshots.rejectedRowCount).toBe(4);
    expect(snapshots.alarms).toHaveLength(1);
    expect(snapshots.ecsServices).toEqual([]);
    // With no ECS rows left, the inventory counts as never read.
    expect(snapshots.inventoryAsOfDay).toBeNull();
    expect(snapshots.budgets).toEqual([]);
    expect(snapshots.platforms).toEqual([]);
  });

  it("reports a family that was never collected as empty, not as stale", () => {
    const snapshots = readCostSnapshots([]);

    expect(snapshots).toMatchObject({
      accounts: [],
      ecsServices: [],
      inventoryAsOfDay: null,
      alarms: [],
      alarmsAsOfDay: null,
      budgets: [],
      budgetAsOfDay: null,
      platforms: [],
      rejectedRowCount: 0,
    });
  });

  it("never marks an account as Uday's on a flag it cannot vouch for", () => {
    const snapshots = readCostSnapshots([
      // A flag that is not a boolean is not trusted: the row is skipped.
      row("account", "1", { description: null, isCurrentAccount: "yes" }),
      // No flag at all is read as "not Uday's account".
      row("account", "2", { description: null }),
    ]);

    expect(snapshots.rejectedRowCount).toBe(1);
    expect(snapshots.accounts).toEqual([
      { accountId: "2", description: null, isCurrentAccount: false },
    ]);
  });
});
