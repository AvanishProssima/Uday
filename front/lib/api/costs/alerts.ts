import type {
  CostAlert,
  CostArchitecture,
  CostBudgetView,
  CostDashboardPlatform,
  CostDashboardRun,
  CostRecordTypeSplit,
} from "@app/lib/api/costs/types";

/**
 * The dashboard's alert strip (spec #505). Pure: alerts are derived from the
 * latest data on every read, so they cannot go stale the way stored alerts do,
 * and nothing has to be acknowledged or cleared.
 */

/** A platform's quota usage above this raises a warning. */
export const QUOTA_WARNING_RATIO = 0.75;

/** A platform's quota usage above this raises a critical alert. */
export const QUOTA_CRITICAL_RATIO = 0.9;

/** Spend no node accounts for is only material above this amount... */
export const UNMAPPED_SPEND_ALERT_MICRO_USD = 5_000_000;

/** ...and above this share of the account's usage. */
export const UNMAPPED_SPEND_ALERT_RATIO = 0.01;

/** Credits covering this share of usage are worth saying out loud. */
export const CREDITS_COVERING_RATIO = 0.95;

function quotaAlert(platform: CostDashboardPlatform): CostAlert | null {
  if (platform.quota === null || platform.quota.limit <= 0) {
    return null;
  }
  const ratio = platform.quota.used / platform.quota.limit;
  if (ratio < QUOTA_WARNING_RATIO) {
    return null;
  }
  const percent = Math.round(ratio * 100);
  return {
    id: `quota-${platform.id}`,
    severity: ratio >= QUOTA_CRITICAL_RATIO ? "critical" : "warning",
    title: `${platform.label} is at ${percent}% of its quota`,
    detail: `${platform.quota.used.toLocaleString("en-US")} of ${platform.quota.limit.toLocaleString("en-US")} ${platform.quota.unit} used.`,
  };
}

function budgetAlert(budget: CostBudgetView | null): CostAlert | null {
  if (
    budget === null ||
    budget.limitMicroUsd === null ||
    budget.limitMicroUsd <= 0
  ) {
    return null;
  }
  if (
    budget.actualMicroUsd !== null &&
    budget.actualMicroUsd >= budget.limitMicroUsd
  ) {
    return {
      id: "budget-exceeded",
      severity: "critical",
      title: "Monthly budget exceeded",
      detail: `AWS reports ${budget.actualMicroUsd} of ${budget.limitMicroUsd} (micro-USD) already spent this period.`,
    };
  }
  if (
    budget.forecastMicroUsd !== null &&
    budget.forecastMicroUsd >= budget.limitMicroUsd
  ) {
    return {
      id: "budget-forecast",
      severity: "warning",
      title: "Forecast exceeds the monthly budget",
      detail: `AWS forecasts ${budget.forecastMicroUsd} against a budget of ${budget.limitMicroUsd} (micro-USD).`,
    };
  }
  return null;
}

function collectorAlerts({
  latestRun,
  isStale,
}: {
  latestRun: CostDashboardRun | null;
  isStale: boolean;
}): CostAlert[] {
  if (latestRun === null) {
    return [
      {
        id: "collector-never-ran",
        severity: "info",
        title: "No data collected yet",
        detail: "Run the collector to populate the dashboard.",
      },
    ];
  }
  const failedSources = latestRun.sources
    .filter((source) => source.status === "error")
    .map((source) => source.id);
  const alerts: CostAlert[] = [];
  if (latestRun.status === "failed") {
    alerts.push({
      id: "collector-failed",
      severity: "critical",
      title: "Data collection failed",
      detail: `Every source failed on the last run: ${failedSources.join(", ")}.`,
    });
  } else if (latestRun.status === "partial") {
    alerts.push({
      id: "collector-partial",
      severity: "warning",
      title: "Some data sources failed",
      detail: `The last run could not read: ${failedSources.join(", ")}.`,
    });
  }
  if (isStale) {
    alerts.push({
      id: "collector-stale",
      severity: "warning",
      title: "Data may be stale",
      detail: "The last collection started more than 30 hours ago.",
    });
  }
  return alerts;
}

function alarmAlert(architecture: CostArchitecture): CostAlert | null {
  const alarming = [
    ...architecture.nodes.flatMap((node) => node.alarms),
    ...architecture.unassignedAlarms,
  ].filter((alarm) => alarm.state === "ALARM");
  if (alarming.length === 0) {
    return null;
  }
  return {
    id: "alarms-firing",
    severity: "critical",
    title: `${alarming.length} alarm${alarming.length === 1 ? "" : "s"} firing`,
    detail: alarming.map((alarm) => alarm.alarmName).join(", "),
  };
}

function driftAlerts(architecture: CostArchitecture): CostAlert[] {
  const alerts: CostAlert[] = [];
  if (architecture.unmappedServices.length > 0) {
    alerts.push({
      id: "drift-unmapped-services",
      severity: "warning",
      title: "Services running that the map does not show",
      detail: architecture.unmappedServices.join(", "),
    });
  }
  const isMaterial =
    architecture.unmappedUsageMicroUsd >= UNMAPPED_SPEND_ALERT_MICRO_USD &&
    architecture.unmappedUsageMicroUsd >=
      (architecture.unmappedUsageMicroUsd + architecture.mappedUsageMicroUsd) *
        UNMAPPED_SPEND_ALERT_RATIO;
  if (isMaterial) {
    alerts.push({
      id: "drift-unmapped-spend",
      severity: "warning",
      title: "Spend that no node accounts for",
      detail: `${architecture.unmappedUsageMicroUsd} micro-USD of the period's usage is not attributed to any node.`,
    });
  }
  return alerts;
}

function creditsAlert(totals: CostRecordTypeSplit): CostAlert | null {
  if (totals.usageMicroUsd <= 0 || totals.creditMicroUsd >= 0) {
    return null;
  }
  const coveredRatio = -totals.creditMicroUsd / totals.usageMicroUsd;
  if (coveredRatio < CREDITS_COVERING_RATIO) {
    return null;
  }
  return {
    id: "credits-hide-spend",
    severity: "info",
    title: "Credits are hiding the spend",
    detail: `Promotional credits covered ${Math.round(coveredRatio * 100)}% of this period's usage. The invoice does not show the real run-rate.`,
  };
}

export function deriveCostAlerts({
  platforms,
  budget,
  latestRun,
  isStale,
  architecture,
  totals,
}: {
  platforms: readonly CostDashboardPlatform[];
  budget: CostBudgetView | null;
  latestRun: CostDashboardRun | null;
  isStale: boolean;
  architecture: CostArchitecture;
  totals: CostRecordTypeSplit;
}): CostAlert[] {
  const severityOrder = { critical: 0, warning: 1, info: 2 } as const;
  const optional = [
    alarmAlert(architecture),
    budgetAlert(budget),
    ...collectorAlerts({ latestRun, isStale }),
    ...platforms.map(quotaAlert),
    ...driftAlerts(architecture),
    creditsAlert(totals),
  ];
  return optional
    .filter((alert): alert is CostAlert => alert !== null)
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
}
