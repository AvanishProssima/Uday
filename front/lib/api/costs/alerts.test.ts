import type {
  CostAlert,
  CostArchitecture,
  CostDashboardPlatform,
  CostDashboardRun,
  CostRecordTypeSplit,
} from "@app/lib/api/costs/types";
import { describe, expect, it } from "vitest";

import {
  deriveCostAlerts,
  QUOTA_CRITICAL_RATIO,
  QUOTA_WARNING_RATIO,
  UNMAPPED_SPEND_ALERT_MICRO_USD,
} from "./alerts";

const MICRO_USD_PER_USD = 1_000_000;

function platform(
  overrides: Partial<CostDashboardPlatform> & {
    id: CostDashboardPlatform["id"];
  }
): CostDashboardPlatform {
  return {
    label: overrides.id,
    kind: "api",
    category: "ai",
    note: "",
    envVar: null,
    status: "quota_only",
    countsTowardTotal: false,
    periodMicroUsd: null,
    monthMicroUsd: null,
    quota: null,
    details: {},
    error: null,
    asOfDay: "2026-11-27",
    ...overrides,
  };
}

const EMPTY_SPLIT: CostRecordTypeSplit = {
  usageMicroUsd: 0,
  creditMicroUsd: 0,
  taxMicroUsd: 0,
  refundMicroUsd: 0,
  otherMicroUsd: 0,
  netMicroUsd: 0,
};

function architecture(
  overrides: Partial<CostArchitecture> = {}
): CostArchitecture {
  return {
    nodes: [],
    edges: [],
    zones: [],
    region: "ap-southeast-2",
    undrawnNote: "",
    unmappedServices: [],
    missingServices: [],
    unmappedSpend: [],
    unmappedUsageMicroUsd: 0,
    mappedUsageMicroUsd: 0,
    isInventoryAvailable: true,
    inventoryAsOfDay: "2026-11-27",
    unassignedAlarms: [],
    alarmsAsOfDay: "2026-11-27",
    fargate: null,
    ...overrides,
  };
}

function run(overrides: Partial<CostDashboardRun> = {}): CostDashboardRun {
  return {
    startedAt: "2026-11-27T06:15:00.000Z",
    finishedAt: "2026-11-27T06:15:40.000Z",
    status: "success",
    trigger: "schedule",
    sources: [
      { id: "cost_explorer", status: "success", durationMs: 900 },
      { id: "firecrawl", status: "not_configured", durationMs: 1 },
    ],
    ...overrides,
  };
}

const SUCCESS_RUN = run();
const NO_ALERTS_CONTEXT = {
  platforms: [] as CostDashboardPlatform[],
  budget: null,
  latestRun: SUCCESS_RUN,
  isStale: false,
  architecture: architecture(),
  totals: EMPTY_SPLIT,
};

function ids(alerts: CostAlert[]): string[] {
  return alerts.map((alert) => alert.id);
}

describe("deriveCostAlerts", () => {
  it("raises nothing when everything is in order", () => {
    expect(deriveCostAlerts(NO_ALERTS_CONTEXT)).toEqual([]);
  });

  it("says so when nothing has ever been collected", () => {
    const alerts = deriveCostAlerts({
      ...NO_ALERTS_CONTEXT,
      latestRun: null,
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: "collector-never-ran",
      severity: "info",
    });
  });

  it("names the sources that failed on a partial run", () => {
    const alerts = deriveCostAlerts({
      ...NO_ALERTS_CONTEXT,
      latestRun: run({
        status: "partial",
        sources: [
          { id: "cost_explorer", status: "success", durationMs: 1 },
          {
            id: "ecs_inventory",
            status: "error",
            durationMs: 2,
            error: "AccessDeniedException",
          },
          {
            id: "alarms",
            status: "error",
            durationMs: 3,
            error: "AccessDeniedException",
          },
        ],
      }),
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: "collector-partial",
      severity: "warning",
      detail: "The last run could not read: ecs_inventory, alarms.",
    });
  });

  it("raises a critical alert when every source failed", () => {
    const alerts = deriveCostAlerts({
      ...NO_ALERTS_CONTEXT,
      latestRun: run({
        status: "failed",
        sources: [
          { id: "cost_explorer", status: "error", durationMs: 1, error: "x" },
          { id: "firecrawl", status: "not_configured", durationMs: 1 },
        ],
      }),
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: "collector-failed",
      severity: "critical",
      detail: "Every source failed on the last run: cost_explorer.",
    });
  });

  it("warns when the data is stale", () => {
    const alerts = deriveCostAlerts({ ...NO_ALERTS_CONTEXT, isStale: true });

    expect(ids(alerts)).toEqual(["collector-stale"]);
    expect(alerts[0].severity).toBe("warning");
  });

  describe("quota", () => {
    it("stays quiet below the warning threshold", () => {
      expect(
        deriveCostAlerts({
          ...NO_ALERTS_CONTEXT,
          platforms: [
            platform({
              id: "browserless",
              quota: {
                used: 700,
                limit: 1_000,
                unit: "units",
                periodStart: null,
                periodEnd: null,
              },
            }),
          ],
        })
      ).toEqual([]);
    });

    it("warns at the warning threshold and is critical at the critical one", () => {
      const withUsage = (used: number) =>
        deriveCostAlerts({
          ...NO_ALERTS_CONTEXT,
          platforms: [
            platform({
              id: "browserless",
              label: "Browserless",
              quota: {
                used,
                limit: 1_000,
                unit: "units",
                periodStart: null,
                periodEnd: null,
              },
            }),
          ],
        });

      const warning = withUsage(QUOTA_WARNING_RATIO * 1_000);
      expect(warning).toHaveLength(1);
      expect(warning[0]).toMatchObject({
        id: "quota-browserless",
        severity: "warning",
        title: "Browserless is at 75% of its quota",
      });

      const critical = withUsage(QUOTA_CRITICAL_RATIO * 1_000);
      expect(critical[0]).toMatchObject({
        id: "quota-browserless",
        severity: "critical",
        title: "Browserless is at 90% of its quota",
      });
    });

    it("never divides by a zero or missing quota", () => {
      expect(
        deriveCostAlerts({
          ...NO_ALERTS_CONTEXT,
          platforms: [
            platform({
              id: "workos",
              quota: {
                used: 50,
                limit: 0,
                unit: "MAU",
                periodStart: null,
                periodEnd: null,
              },
            }),
            platform({ id: "e2b", status: "usage_only", quota: null }),
          ],
        })
      ).toEqual([]);
    });
  });

  describe("budget", () => {
    const budget = (
      actualMicroUsd: number | null,
      forecastMicroUsd: number | null
    ) => ({
      budgetName: "prossima-prod-gross-monthly-cost",
      limitMicroUsd: 1_200 * MICRO_USD_PER_USD,
      actualMicroUsd,
      forecastMicroUsd,
      periodStart: "2026-11-01",
      asOfDay: "2026-11-27",
    });

    it("stays quiet while the forecast is under the limit", () => {
      expect(
        deriveCostAlerts({
          ...NO_ALERTS_CONTEXT,
          budget: budget(1_100 * MICRO_USD_PER_USD, 1_150 * MICRO_USD_PER_USD),
        })
      ).toEqual([]);
    });

    it("warns when the forecast goes over the limit", () => {
      // The platform's real numbers on 2026-11-28.
      const alerts = deriveCostAlerts({
        ...NO_ALERTS_CONTEXT,
        budget: budget(1_147_777_000, 1_260_810_000),
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        id: "budget-forecast",
        severity: "warning",
        title: "Forecast exceeds the monthly budget",
      });
    });

    it("raises a critical alert once the limit itself is passed", () => {
      const alerts = deriveCostAlerts({
        ...NO_ALERTS_CONTEXT,
        budget: budget(1_250 * MICRO_USD_PER_USD, 1_400 * MICRO_USD_PER_USD),
      });

      expect(ids(alerts)).toEqual(["budget-exceeded"]);
      expect(alerts[0].severity).toBe("critical");
    });
  });

  describe("alarms and drift", () => {
    it("raises a critical alert naming the alarms that fire", () => {
      const alerts = deriveCostAlerts({
        ...NO_ALERTS_CONTEXT,
        architecture: architecture({
          nodes: [
            {
              id: "front-api",
              label: "front-api",
              sublabel: null,
              zone: "compute",
              column: 0,
              row: 2,
              description: "",
              ecsService: "front-api",
              state: "critical",
              stateDetail: null,
              ecs: null,
              usageMicroUsd: null,
              isEstimatedCost: false,
              alarms: [
                {
                  alarmName: "prossima-prod-front-api-no-running-task",
                  state: "ALARM",
                },
                {
                  alarmName: "prossima-prod-front-api-target-5xx",
                  state: "OK",
                },
              ],
              consolePath: null,
            },
          ],
          unassignedAlarms: [
            { alarmName: "prossima-prod-canary-lambda-errors", state: "ALARM" },
          ],
        }),
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        id: "alarms-firing",
        severity: "critical",
        title: "2 alarms firing",
        detail:
          "prossima-prod-front-api-no-running-task, prossima-prod-canary-lambda-errors",
      });
    });

    it("warns about services running that the map does not show", () => {
      const alerts = deriveCostAlerts({
        ...NO_ALERTS_CONTEXT,
        architecture: architecture({
          unmappedServices: ["prossima-prod-mystery"],
        }),
      });

      expect(ids(alerts)).toEqual(["drift-unmapped-services"]);
      expect(alerts[0].detail).toBe("prossima-prod-mystery");
    });

    it("warns about unmapped spend only once it is material", () => {
      const withUnmapped = (
        unmappedUsageMicroUsd: number,
        mappedUsageMicroUsd: number
      ) =>
        ids(
          deriveCostAlerts({
            ...NO_ALERTS_CONTEXT,
            architecture: architecture({
              unmappedUsageMicroUsd,
              mappedUsageMicroUsd,
            }),
          })
        );

      // Under the absolute floor: noise.
      expect(
        withUnmapped(
          UNMAPPED_SPEND_ALERT_MICRO_USD - 1,
          900 * MICRO_USD_PER_USD
        )
      ).toEqual([]);
      // Above the floor but a rounding error of the total: still noise.
      expect(
        withUnmapped(UNMAPPED_SPEND_ALERT_MICRO_USD, 900 * MICRO_USD_PER_USD)
      ).toEqual([]);
      // Material in both senses.
      expect(
        withUnmapped(10 * MICRO_USD_PER_USD, 100 * MICRO_USD_PER_USD)
      ).toEqual(["drift-unmapped-spend"]);
    });
  });

  describe("credits", () => {
    it("says when credits are hiding nearly all of the spend", () => {
      const alerts = deriveCostAlerts({
        ...NO_ALERTS_CONTEXT,
        totals: {
          ...EMPTY_SPLIT,
          usageMicroUsd: 1_147 * MICRO_USD_PER_USD,
          creditMicroUsd: -1_140 * MICRO_USD_PER_USD,
        },
      });

      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        id: "credits-hide-spend",
        severity: "info",
        title: "Credits are hiding the spend",
        detail:
          "Promotional credits covered 99% of this period's usage. The invoice does not show the real run-rate.",
      });
    });

    it("stays quiet when credits cover only part of the spend", () => {
      expect(
        deriveCostAlerts({
          ...NO_ALERTS_CONTEXT,
          totals: {
            ...EMPTY_SPLIT,
            usageMicroUsd: 100,
            creditMicroUsd: -40,
          },
        })
      ).toEqual([]);
    });
  });

  it("orders alerts most severe first", () => {
    const alerts = deriveCostAlerts({
      platforms: [
        platform({
          id: "browserless",
          quota: {
            used: 950,
            limit: 1_000,
            unit: "units",
            periodStart: null,
            periodEnd: null,
          },
        }),
      ],
      budget: {
        budgetName: "b",
        limitMicroUsd: 100,
        actualMicroUsd: 50,
        forecastMicroUsd: 120,
        periodStart: null,
        asOfDay: "2026-11-27",
      },
      latestRun: run({
        status: "partial",
        sources: [{ id: "alarms", status: "error", durationMs: 1 }],
      }),
      isStale: true,
      architecture: architecture(),
      totals: {
        ...EMPTY_SPLIT,
        usageMicroUsd: 100,
        creditMicroUsd: -100,
      },
    });

    expect(ids(alerts)).toEqual([
      "quota-browserless",
      "budget-forecast",
      "collector-partial",
      "collector-stale",
      "credits-hide-spend",
    ]);
    expect(alerts.map((alert) => alert.severity)).toEqual([
      "critical",
      "warning",
      "warning",
      "warning",
      "info",
    ]);
  });
});
