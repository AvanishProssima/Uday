import config from "@app/lib/api/config";
import {
  buildDailySeries,
  buildServiceSpend,
  type CostAccount,
  computePeriod,
  computeRunRate,
  countCoveredDays,
  isDetailRow,
  periodLengthDays,
  summarizeByAccount,
  summarizeRecordTypes,
} from "@app/lib/api/costs/aggregation";
import { deriveCostAlerts } from "@app/lib/api/costs/alerts";
import {
  buildArchitecture,
  buildUsageLines,
} from "@app/lib/api/costs/architecture";
import { COST_PLATFORMS } from "@app/lib/api/costs/platforms";
import {
  type CostSnapshots,
  readCostSnapshots,
} from "@app/lib/api/costs/snapshots";
import {
  formatUtcDay,
  monthStartDay,
  parseUtcDay,
} from "@app/lib/api/costs/time";
import type {
  CostBudgetView,
  CostDashboardPlatform,
  CostDashboardRun,
  CostWorkspaceAttribution,
  CostWorkspaceModelSpend,
  GetCostDashboardResponseBody,
} from "@app/lib/api/costs/types";
import {
  type CostAwsFactRow,
  type CostCollectionRunRow,
  type CostLlmUsageRow,
  type CostManualEntryRow,
  CostResource,
} from "@app/lib/resources/cost_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { assertNever } from "@app/types/shared/utils/assert_never";
import { z } from "zod";

/**
 * Assembles the Cost & Architecture dashboard payload (spec #505) from stored
 * facts and snapshots. Nothing here calls AWS or any third party: the page
 * renders what the collector last stored, and says so when that is old.
 */

/** Without a collection for this long, the data is reported as stale. */
const STALE_AFTER_MS = 30 * 60 * 60 * 1000;

const PERIOD_DAY_OPTIONS = [30, 60, 90] as const;

export function isCostPeriodDays(days: number): boolean {
  return (PERIOD_DAY_OPTIONS as readonly number[]).includes(days);
}

/** `?days=` of the dashboard route: the period length in days. */
export const CostDashboardQuerySchema = z.object({
  days: z.coerce
    .number()
    .refine((value) => isCostPeriodDays(value), "days must be 30, 60 or 90")
    .optional()
    .default(30),
});

function isWithinDays(
  item: { day: string },
  startDay: string,
  endDay: string
): boolean {
  return item.day >= startDay && item.day <= endDay;
}

type LlmTotals = {
  costMicroUsd: number;
  promptTokens: number;
  completionTokens: number;
  runCount: number;
};

const ZERO_LLM_TOTALS: LlmTotals = {
  costMicroUsd: 0,
  promptTokens: 0,
  completionTokens: 0,
  runCount: 0,
};

function sumLlm(rows: readonly CostLlmUsageRow[]): LlmTotals {
  return rows.reduce(
    (totals, row): LlmTotals => ({
      costMicroUsd: totals.costMicroUsd + row.costMicroUsd,
      promptTokens: totals.promptTokens + row.promptTokens,
      completionTokens: totals.completionTokens + row.completionTokens,
      runCount: totals.runCount + row.runCount,
    }),
    ZERO_LLM_TOTALS
  );
}

function toBudgetView(snapshots: CostSnapshots): CostBudgetView | null {
  const budget = snapshots.budgets[0];
  if (budget === undefined) {
    return null;
  }
  return {
    budgetName: budget.budgetName,
    limitMicroUsd: budget.limitMicroUsd,
    actualMicroUsd: budget.actualMicroUsd,
    forecastMicroUsd: budget.forecastMicroUsd,
    periodStart: budget.periodStart,
    asOfDay: snapshots.budgetAsOfDay ?? "",
  };
}

function buildPlatforms({
  facts,
  snapshots,
  manualEntries,
  llmUsageRows,
  startDay,
  endDay,
  monthStart,
  periodUsageMicroUsd,
  monthUsageMicroUsd,
  currentAccountId,
}: {
  facts: readonly CostAwsFactRow[];
  snapshots: CostSnapshots;
  manualEntries: readonly CostManualEntryRow[];
  llmUsageRows: readonly CostLlmUsageRow[];
  startDay: string;
  endDay: string;
  monthStart: string;
  periodUsageMicroUsd: number;
  monthUsageMicroUsd: number;
  currentAccountId: string | null;
}): CostDashboardPlatform[] {
  // Uday's own usage and everyone else's, both from the same detail rows so
  // they always add up to the period's usage.
  const detailUsageMicroUsdByAccount = new Map<string, number>();
  for (const fact of facts) {
    if (isDetailRow(fact) && isWithinDays(fact, startDay, endDay)) {
      detailUsageMicroUsdByAccount.set(
        fact.linkedAccount,
        (detailUsageMicroUsdByAccount.get(fact.linkedAccount) ?? 0) +
          fact.amountMicroUsd
      );
    }
  }
  const udayDetailUsageMicroUsd = currentAccountId
    ? (detailUsageMicroUsdByAccount.get(currentAccountId) ?? 0)
    : 0;
  const otherAccountsDetailUsageMicroUsd = [
    ...detailUsageMicroUsdByAccount.entries(),
  ]
    .filter(([accountId]) => accountId !== currentAccountId)
    .reduce((sum, [, usageMicroUsd]) => sum + usageMicroUsd, 0);

  return COST_PLATFORMS.map((platform): CostDashboardPlatform => {
    const base = {
      id: platform.id,
      label: platform.label,
      kind: platform.kind,
      category: platform.category,
      note: platform.note,
      envVar: platform.envVar,
      countsTowardTotal: platform.countsTowardTotal,
      quota: null,
      error: null,
      periodMicroUsd: null,
      monthMicroUsd: null,
      asOfDay: null,
    };
    switch (platform.kind) {
      case "aws":
        return {
          ...base,
          status: "measured",
          periodMicroUsd: periodUsageMicroUsd,
          monthMicroUsd: monthUsageMicroUsd,
          details: {
            udayUsageMicroUsd: udayDetailUsageMicroUsd,
            otherAccountsUsageMicroUsd: otherAccountsDetailUsageMicroUsd,
          },
        };
      case "llm": {
        const periodUsage = sumLlm(
          llmUsageRows.filter((row) => isWithinDays(row, startDay, endDay))
        );
        return {
          ...base,
          status: "measured",
          periodMicroUsd: periodUsage.costMicroUsd,
          monthMicroUsd: sumLlm(
            llmUsageRows.filter(
              (row) => row.day >= monthStart && row.day <= endDay
            )
          ).costMicroUsd,
          details: {
            runs: periodUsage.runCount,
            promptTokens: periodUsage.promptTokens,
            completionTokens: periodUsage.completionTokens,
          },
        };
      }
      case "manual": {
        const entry = manualEntries.find(
          (candidate) =>
            candidate.platform === platform.id && candidate.month === monthStart
        );
        return {
          ...base,
          status: "manual",
          monthMicroUsd: entry === undefined ? null : entry.amountMicroUsd,
          details:
            entry === undefined
              ? { entered: false }
              : {
                  entered: true,
                  originalAmount: entry.originalAmount,
                  originalCurrency: entry.originalCurrency,
                  note: entry.note,
                },
        };
      }
      case "api": {
        const snapshot = snapshots.platforms.find(
          (candidate) => candidate.platformId === platform.id
        );
        return {
          ...base,
          status: snapshot === undefined ? "not_connected" : snapshot.status,
          quota: snapshot?.quota ?? null,
          details: snapshot?.details ?? { collected: false },
          error: snapshot?.error ?? null,
          asOfDay: snapshot?.lastSuccessDay ?? null,
        };
      }
      default:
        return assertNever(platform.kind);
    }
  });
}

/**
 * Direct model spend per workspace, and each workspace's share of shared
 * infrastructure. The share is apportioned by share of model spend and is an
 * estimate; when there is no model spend to share by there is no allocation.
 */
async function buildWorkspaces({
  llmUsageRows,
  startDay,
  endDay,
  sharedInfraPoolMicroUsd,
}: {
  llmUsageRows: readonly CostLlmUsageRow[];
  startDay: string;
  endDay: string;
  sharedInfraPoolMicroUsd: number;
}): Promise<CostWorkspaceAttribution[]> {
  const rowsByWorkspace = new Map<number, CostLlmUsageRow[]>();
  for (const row of llmUsageRows) {
    if (isWithinDays(row, startDay, endDay)) {
      const rows = rowsByWorkspace.get(row.workspaceId);
      if (rows === undefined) {
        rowsByWorkspace.set(row.workspaceId, [row]);
      } else {
        rows.push(row);
      }
    }
  }

  const workspaceModelIds = [...rowsByWorkspace.keys()];
  const workspaces =
    workspaceModelIds.length === 0
      ? []
      : await WorkspaceResource.fetchByModelIds(workspaceModelIds);
  const identityByModelId = new Map(
    workspaces.map((workspace) => [
      workspace.id,
      { workspaceId: workspace.sId, workspaceName: workspace.name },
    ])
  );

  const totalsByWorkspace = new Map(
    [...rowsByWorkspace.entries()].map(
      ([workspaceModelId, rows]) => [workspaceModelId, sumLlm(rows)] as const
    )
  );
  const totalDirectMicroUsd = [...totalsByWorkspace.values()].reduce(
    (sum, totals) => sum + totals.costMicroUsd,
    0
  );

  return workspaceModelIds
    .map((workspaceModelId): CostWorkspaceAttribution => {
      const rows = rowsByWorkspace.get(workspaceModelId) ?? [];
      const totals = totalsByWorkspace.get(workspaceModelId) ?? ZERO_LLM_TOTALS;
      const identity = identityByModelId.get(workspaceModelId);
      // One line per model: the rows are per day, the payload is per period.
      const costByModel = new Map<string, CostWorkspaceModelSpend>();
      for (const row of rows) {
        const key = `${row.providerId}|${row.modelId}`;
        costByModel.set(key, {
          providerId: row.providerId,
          modelId: row.modelId,
          costMicroUsd:
            (costByModel.get(key)?.costMicroUsd ?? 0) + row.costMicroUsd,
        });
      }
      return {
        workspaceId: identity?.workspaceId ?? "",
        workspaceName:
          identity?.workspaceName ?? `Workspace ${workspaceModelId}`,
        directMicroUsd: totals.costMicroUsd,
        promptTokens: totals.promptTokens,
        completionTokens: totals.completionTokens,
        runCount: totals.runCount,
        models: [...costByModel.values()].sort(
          (a, b) => b.costMicroUsd - a.costMicroUsd
        ),
        allocatedMicroUsd:
          totalDirectMicroUsd > 0 && sharedInfraPoolMicroUsd > 0
            ? Math.round(
                (sharedInfraPoolMicroUsd * totals.costMicroUsd) /
                  totalDirectMicroUsd
              )
            : null,
      };
    })
    .sort((a, b) => b.directMicroUsd - a.directMicroUsd);
}

function toRunView(run: CostCollectionRunRow | null): CostDashboardRun | null {
  if (run === null) {
    return null;
  }
  return {
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    status: run.status,
    trigger: run.trigger,
    sources: run.sources,
  };
}

export async function getCostDashboard({
  days,
  now = new Date(),
}: {
  days: number;
  now?: Date;
}): Promise<GetCostDashboardResponseBody> {
  const todayDay = formatUtcDay(now);
  const latestDataDay = await CostResource.getLatestAwsFactDay();
  const period = computePeriod({ days, latestDataDay, todayDay });
  const monthStart = monthStartDay(period.endDay);
  const llmSinceDay =
    period.startDay < monthStart ? period.startDay : monthStart;

  const [facts, snapshotRows, manualEntries, latestRun, llmUsageRows] =
    await Promise.all([
      CostResource.getAwsFactsSince(period.fetchSinceDay),
      CostResource.getSnapshots(),
      CostResource.listManualEntries(),
      CostResource.getLatestCollectionRun(),
      CostResource.getLlmUsageSince(parseUtcDay(llmSinceDay)),
    ]);
  const snapshots = readCostSnapshots(snapshotRows);

  const currentAccountId =
    snapshots.accounts.find((account) => account.isCurrentAccount)?.accountId ??
    null;
  // Uday's own account first, then the others by id: the order every account
  // breakdown and the spend chart follow.
  const accounts: CostAccount[] = [...snapshots.accounts]
    .sort(
      (a, b) =>
        Number(b.accountId === currentAccountId) -
          Number(a.accountId === currentAccountId) ||
        a.accountId.localeCompare(b.accountId)
    )
    .map((account) => ({
      accountId: account.accountId,
      description: account.description,
      isCurrentAccount: account.accountId === currentAccountId,
    }));
  const factsIn = (startDay: string, endDay: string): CostAwsFactRow[] =>
    facts.filter((fact) => isWithinDays(fact, startDay, endDay));

  const totals = summarizeRecordTypes(factsIn(period.startDay, period.endDay));
  const previousTotals = summarizeRecordTypes(
    factsIn(period.previousStartDay, period.previousEndDay)
  );
  const series = buildDailySeries({
    facts,
    accounts,
    startDay: period.startDay,
    endDay: period.endDay,
  });
  const runRate = computeRunRate({ series, endDay: period.endDay });
  const budget = toBudgetView(snapshots);

  const architecture = buildArchitecture({
    usageLines:
      currentAccountId === null
        ? []
        : buildUsageLines({
            facts,
            accountId: currentAccountId,
            startDay: period.startDay,
            endDay: period.endDay,
          }),
    services: snapshots.ecsServices,
    taskDefinitions: snapshots.taskDefinitions,
    isInventoryAvailable: snapshots.inventoryAsOfDay !== null,
    inventoryAsOfDay: snapshots.inventoryAsOfDay,
    alarms: snapshots.alarms,
    alarmsAsOfDay: snapshots.alarmsAsOfDay,
    region: config.getOptionalAwsRegion(),
  });

  const monthToDate = summarizeRecordTypes(factsIn(monthStart, period.endDay));
  const platforms = buildPlatforms({
    facts,
    snapshots,
    manualEntries,
    llmUsageRows,
    startDay: period.startDay,
    endDay: period.endDay,
    monthStart,
    periodUsageMicroUsd: totals.usageMicroUsd,
    monthUsageMicroUsd: monthToDate.usageMicroUsd,
    currentAccountId,
  });

  // Shared infrastructure to apportion: Uday's own usage minus what Bedrock
  // already bills for the models each workspace ran.
  const bedrockUsageMicroUsd = facts
    .filter(
      (fact) =>
        isDetailRow(fact) &&
        fact.linkedAccount === currentAccountId &&
        fact.service.includes("Bedrock") &&
        isWithinDays(fact, period.startDay, period.endDay)
    )
    .reduce((sum, fact) => sum + fact.amountMicroUsd, 0);
  const udayUsageMicroUsd =
    summarizeByAccount({
      facts: factsIn(period.startDay, period.endDay),
      accounts,
      startDay: period.startDay,
      endDay: period.endDay,
    }).find((account) => account.isCurrentAccount)?.usageMicroUsd ?? 0;
  const workspaces = await buildWorkspaces({
    llmUsageRows,
    startDay: period.startDay,
    endDay: period.endDay,
    sharedInfraPoolMicroUsd: Math.max(
      udayUsageMicroUsd - bedrockUsageMicroUsd,
      0
    ),
  });

  const latestRunView = toRunView(latestRun);
  const isStale =
    latestRun === null ||
    now.getTime() - latestRun.startedAt.getTime() > STALE_AFTER_MS;

  return {
    generatedAt: now.toISOString(),
    period: {
      startDay: period.startDay,
      endDay: period.endDay,
      days: periodLengthDays(period.startDay, period.endDay),
      previousStartDay: period.previousStartDay,
      previousEndDay: period.previousEndDay,
      coveredDays: countCoveredDays({
        series,
        startDay: period.startDay,
        endDay: period.endDay,
      }),
      previousCoveredDays: countCoveredDays({
        series: buildDailySeries({
          facts,
          accounts,
          startDay: period.previousStartDay,
          endDay: period.previousEndDay,
        }),
        startDay: period.previousStartDay,
        endDay: period.previousEndDay,
      }),
    },
    latestDataDay,
    currentAccountId,
    accounts: accounts.map((account) => ({
      accountId: account.accountId,
      description: account.description,
      isCurrentAccount: account.isCurrentAccount,
    })),
    overview: {
      totals,
      totalsByAccount: summarizeByAccount({
        facts: factsIn(period.startDay, period.endDay),
        accounts,
        startDay: period.startDay,
        endDay: period.endDay,
      }),
      previousTotals,
      monthToDate,
      monthToDateByAccount: summarizeByAccount({
        facts: factsIn(monthStart, period.endDay),
        accounts,
        startDay: monthStart,
        endDay: period.endDay,
      }),
      series,
      services: buildServiceSpend({
        facts,
        startDay: period.startDay,
        endDay: period.endDay,
        previousStartDay: period.previousStartDay,
        previousEndDay: period.previousEndDay,
      }),
      runRate,
      budget,
    },
    alerts: deriveCostAlerts({
      platforms,
      budget,
      latestRun: latestRunView,
      isStale,
      architecture,
      totals,
    }),
    platforms,
    architecture,
    workspaces,
    collector: { latestRun: latestRunView, isStale },
  };
}
