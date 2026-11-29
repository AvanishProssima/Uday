import type { CostAwsClients } from "@app/lib/api/costs/aws_clients";
import { readCostSnapshots } from "@app/lib/api/costs/snapshots";
import { fetchCurrentAccountId } from "@app/lib/api/costs/sources/aws_account";
import { fetchAlarmStates } from "@app/lib/api/costs/sources/aws_alarms";
import { fetchCostBudgets } from "@app/lib/api/costs/sources/aws_budgets";
import { fetchCostExplorerFacts } from "@app/lib/api/costs/sources/aws_cost_explorer";
import { fetchEcsInventory } from "@app/lib/api/costs/sources/aws_ecs";
import type {
  PlatformFetchFn,
  PlatformFetchResult,
} from "@app/lib/api/costs/sources/platform_types";
import { singleLine } from "@app/lib/api/costs/sources/platform_types";
import { fetchBrowserlessUsage } from "@app/lib/api/costs/sources/platforms/browserless";
import { fetchE2bSandboxCounts } from "@app/lib/api/costs/sources/platforms/e2b";
import { fetchFirecrawlUsage } from "@app/lib/api/costs/sources/platforms/firecrawl";
import { fetchWorkOSUsers } from "@app/lib/api/costs/sources/platforms/workos";
import { addDays, formatUtcDay } from "@app/lib/api/costs/time";
import {
  CostResource,
  type CostSnapshotRow,
  type CostSnapshotWithDayRow,
} from "@app/lib/resources/cost_resource";
import logger from "@app/logger/logger";
import type {
  CostCollectionRunStatusType,
  CostCollectionSourceResultType,
  CostCollectionTriggerType,
  CostSnapshotKindType,
} from "@app/types/cost";
import { normalizeError } from "@app/types/shared/utils/error_utils";

/**
 * The Cost & Architecture collector (spec #505): one execution reads every
 * source, stores what it learned and records how each source did.
 *
 * Sources are independent. A source that fails is written down, never thrown:
 * one missing IAM permission must not blank the page. The run is idempotent —
 * facts are upserted on their natural key and snapshots are replaced — so a
 * Temporal retry or an operator's "Run now" is always safe.
 */

/**
 * Days re-read on every run. Cost Explorer data arrives late, so the last few
 * days are refreshed rather than only the newest one.
 */
export const COST_REFRESH_DAYS = 3;

/** Days read on the first run, or after the collector has been down. */
export const COST_BACKFILL_DAYS = 62;

/** Facts older than this are dropped: the backfill window plus a full year. */
export const COST_FACT_RETENTION_DAYS = COST_BACKFILL_DAYS + 365;

/**
 * Snapshots older than this are dropped. A healthy family replaces its rows
 * daily; this only removes families whose source stopped reporting.
 */
export const COST_SNAPSHOT_RETENTION_DAYS = 14;

type SourceSummary = Record<string, string | number | boolean>;

/**
 * What a source hands back to the runner. A platform whose key is not
 * configured reports `notConfigured`: it neither succeeded nor failed.
 */
type SourceBodyResult<T> =
  | { value: T; summary?: SourceSummary }
  | { notConfigured: true; summary?: SourceSummary }
  | { error: string };

export type CostCollectorDependencies = {
  aws: CostAwsClients;
  fetchFn: PlatformFetchFn;
  firecrawlApiKey: string | null;
  browserlessApiKey: string | null;
  /** States of the account's sandboxes; null when the E2B key is not configured. */
  listE2bSandboxStates: (() => Promise<(string | undefined)[]>) | null;
  /** One page of users; null when the WorkOS key is not configured. */
  listWorkOSUsers:
    | ((args: { limit: number; after?: string }) => Promise<{
        data: Array<{ last_sign_in_at?: string | null }>;
        // Typed `string | undefined` by the SDK but null arrives on the last
        // page (observed live); the adapter's loop ends on both.
        listMetadata: { after?: string | null };
      }>)
    | null;
  workosMauLimit: number | null;
};

export type CostCollectionOutcome = {
  status: CostCollectionRunStatusType;
  sources: CostCollectionSourceResultType[];
};

/**
 * The window to read on a run, in UTC days and end-exclusive. The in-progress
 * day is left out: it is incomplete and would be rewritten on every run.
 * Pure.
 */
export function computeCollectionWindow({
  todayDay,
  latestFactDay,
}: {
  todayDay: string;
  latestFactDay: string | null;
}): { startDay: string; endDayExclusive: string; isBackfill: boolean } {
  const endDayExclusive = todayDay;
  const refreshStartDay = addDays(todayDay, -COST_REFRESH_DAYS);
  if (latestFactDay === null) {
    return {
      startDay: addDays(todayDay, -COST_BACKFILL_DAYS),
      endDayExclusive,
      isBackfill: true,
    };
  }
  // Re-read the day before the newest one too: it may have been partial.
  const resumeStartDay = addDays(latestFactDay, -1);
  const isBackfill = resumeStartDay < refreshStartDay;
  return {
    startDay: isBackfill ? resumeStartDay : refreshStartDay,
    endDayExclusive,
    isBackfill,
  };
}

/** Overall status of a run from the outcome of each of its sources. Pure. */
export function computeRunStatus(
  sources: readonly CostCollectionSourceResultType[]
): CostCollectionRunStatusType {
  const attempted = sources.filter(
    (source) => source.status !== "not_configured"
  );
  if (
    attempted.length > 0 &&
    attempted.every((source) => source.status === "error")
  ) {
    return "failed";
  }
  return sources.some((source) => source.status === "error")
    ? "partial"
    : "success";
}

/**
 * Run one source in isolation: measure it, and turn whatever went wrong into a
 * recorded outcome instead of an exception.
 */
async function runSource<T>(
  sourceId: string,
  body: () => Promise<SourceBodyResult<T>>
): Promise<{ source: CostCollectionSourceResultType; value: T | null }> {
  const startedAtMs = Date.now();
  try {
    const outcome = await body();
    if ("error" in outcome) {
      return {
        source: {
          id: sourceId,
          status: "error",
          durationMs: Date.now() - startedAtMs,
          error: singleLine(outcome.error),
        },
        value: null,
      };
    }
    if ("notConfigured" in outcome) {
      return {
        source: {
          id: sourceId,
          status: "not_configured",
          durationMs: Date.now() - startedAtMs,
          ...(outcome.summary === undefined
            ? {}
            : { summary: outcome.summary }),
        },
        value: null,
      };
    }
    return {
      source: {
        id: sourceId,
        status: "success",
        durationMs: Date.now() - startedAtMs,
        ...(outcome.summary === undefined ? {} : { summary: outcome.summary }),
      },
      value: outcome.value,
    };
  } catch (err) {
    // Last line of defence around external services and the database: a thrown
    // error here is recorded so the other sources' results still reach the page.
    return {
      source: {
        id: sourceId,
        status: "error",
        durationMs: Date.now() - startedAtMs,
        error: singleLine(normalizeError(err).message),
      },
      value: null,
    };
  }
}

function snapshotRows(
  entries: ReadonlyArray<readonly [string, Record<string, unknown>]>
): CostSnapshotRow[] {
  return entries.map(([key, payload]) => ({ key, payload }));
}

/** Store one snapshot family in full, replacing whatever it held before. */
async function replaceKind(
  todayDay: string,
  kind: CostSnapshotKindType,
  entries: ReadonlyArray<readonly [string, Record<string, unknown>]>
): Promise<void> {
  await CostResource.replaceSnapshots(todayDay, kind, snapshotRows(entries));
}

/**
 * What the previous run left behind, read once up front: the "this is Uday's
 * account" marker and each third-party platform's last successful read.
 */
type PreviousState = {
  currentAccountIds: Set<string>;
  lastSuccessDayByPlatform: Map<string, string>;
};

function readPreviousState(
  snapshots: readonly CostSnapshotWithDayRow[]
): PreviousState {
  // The dashboard reads the same storage through readCostSnapshots; the
  // collector must not carry a second, unvalidated parser for these payloads.
  const read = readCostSnapshots(snapshots);
  if (read.rejectedRowCount > 0) {
    // Rows the schemas no longer understand are skipped; say so, because the
    // previous state they carried (account markers, last-good platform days)
    // is then not seen by this run.
    logger.warn(
      { rejectedRowCount: read.rejectedRowCount },
      "Cost snapshots: rows failed validation while reading previous state."
    );
  }
  return {
    currentAccountIds: new Set(
      read.accounts.flatMap((account) =>
        account.isCurrentAccount ? [account.accountId] : []
      )
    ),
    lastSuccessDayByPlatform: new Map(
      read.platforms.flatMap((platform) =>
        platform.lastSuccessDay === null
          ? []
          : ([[platform.platformId, platform.lastSuccessDay]] as const)
      )
    ),
  };
}

/**
 * Read a third-party platform and replace its stored state. A failed read
 * keeps the day of the last successful one, so the dashboard can say how old
 * the last good number is — and is reported to the runner as a failure, so a
 * broken platform shows up in the run's ledger and in the run's status.
 */
async function collectPlatform({
  todayDay,
  platformId,
  previousLastSuccessDay,
  fetchPlatform,
}: {
  todayDay: string;
  platformId: string;
  previousLastSuccessDay: string | null;
  fetchPlatform: () => Promise<PlatformFetchResult>;
}): Promise<SourceBodyResult<null>> {
  const fetched = await fetchPlatform();
  const lastSuccessDay =
    fetched.status === "success" ? todayDay : previousLastSuccessDay;
  const payload: Record<string, unknown> =
    fetched.status === "success"
      ? {
          platform: platformId,
          status: fetched.quota === null ? "usage_only" : "quota_only",
          quota: fetched.quota,
          details: fetched.details,
          error: null,
          lastSuccessDay,
        }
      : {
          platform: platformId,
          status:
            fetched.status === "not_configured" ? "not_connected" : "error",
          quota: null,
          details: {},
          error: fetched.status === "error" ? singleLine(fetched.error) : null,
          lastSuccessDay,
        };
  // Only this platform's row: the platform sources run side by side.
  await CostResource.replaceSnapshotForKey(
    todayDay,
    "platform",
    platformId,
    payload
  );
  if (fetched.status === "not_configured") {
    return { notConfigured: true, summary: { state: "not_connected" } };
  }
  if (fetched.status === "error") {
    return { error: singleLine(fetched.error) };
  }
  return { value: null, summary: { state: String(payload.status) } };
}

export async function collectCosts({
  trigger,
  dependencies,
  now = new Date(),
}: {
  trigger: CostCollectionTriggerType;
  dependencies: CostCollectorDependencies;
  now?: Date;
}): Promise<CostCollectionOutcome> {
  const todayDay = formatUtcDay(now);
  const { aws } = dependencies;
  const previous = readPreviousState(await CostResource.getSnapshots());
  const runId = await CostResource.startCollectionRun({ trigger });

  // The account the app runs in: the budget source needs it, and it is what
  // "Uday's own spend" means on the dashboard.
  const identity = await runSource("account_identity", async () => {
    const accountId = await fetchCurrentAccountId(aws.accountIdentity);
    return accountId.isErr()
      ? { error: accountId.error.message }
      : { value: accountId.value };
  });
  const currentAccountId: string | null = identity.value ?? null;
  const platformState = (platformId: string) => ({
    todayDay,
    platformId,
    previousLastSuccessDay:
      previous.lastSuccessDayByPlatform.get(platformId) ?? null,
  });

  const [costExplorer, ecsInventory, alarms, budget, ...platforms] =
    await Promise.all([
      runSource("cost_explorer", async () => {
        const window = computeCollectionWindow({
          todayDay,
          latestFactDay: await CostResource.getLatestAwsFactDay(),
        });
        const fetched = await fetchCostExplorerFacts({
          client: aws.costExplorer,
          startDay: window.startDay,
          endDayExclusive: window.endDayExclusive,
        });
        if (fetched.isErr()) {
          return { error: fetched.error.message };
        }
        const { facts, accounts, requestCount } = fetched.value;
        await CostResource.upsertAwsFacts(facts);
        await replaceKind(
          todayDay,
          "account",
          accounts.map((account) => [
            account.id,
            {
              description: account.description,
              // Without an identity on this run the previous marker is kept:
              // it is better than none.
              isCurrentAccount:
                currentAccountId === null
                  ? previous.currentAccountIds.has(account.id)
                  : account.id === currentAccountId,
            },
          ])
        );
        return {
          value: null,
          summary: {
            facts: facts.length,
            requests: requestCount,
            fromDay: window.startDay,
            toDay: addDays(window.endDayExclusive, -1),
            backfill: window.isBackfill,
          },
        };
      }),
      runSource("ecs_inventory", async () => {
        const inventory = await fetchEcsInventory(aws.ecs);
        if (inventory.isErr()) {
          return { error: inventory.error.message };
        }
        await replaceKind(
          todayDay,
          "ecs_service",
          inventory.value.services.map((service) => [
            service.serviceName,
            { ...service },
          ])
        );
        await replaceKind(
          todayDay,
          "task_definition",
          inventory.value.taskDefinitions.map((definition) => [
            definition.taskDefinition,
            { ...definition },
          ])
        );
        return {
          value: null,
          summary: {
            services: inventory.value.services.length,
            taskDefinitions: inventory.value.taskDefinitions.length,
          },
        };
      }),
      runSource("alarms", async () => {
        const fetched = await fetchAlarmStates(aws.alarms);
        if (fetched.isErr()) {
          return { error: fetched.error.message };
        }
        await replaceKind(
          todayDay,
          "alarm",
          fetched.value.map((alarm) => [alarm.alarmName, { ...alarm }])
        );
        return {
          value: null,
          summary: {
            alarms: fetched.value.length,
            alarming: fetched.value.filter((alarm) => alarm.state === "ALARM")
              .length,
          },
        };
      }),
      runSource("budget", async () => {
        if (currentAccountId === null) {
          return {
            error:
              "Skipped: the account identity could not be read on this run",
          };
        }
        const fetched = await fetchCostBudgets(aws.budgets, currentAccountId);
        if (fetched.isErr()) {
          return { error: fetched.error.message };
        }
        await replaceKind(
          todayDay,
          "budget",
          fetched.value.map((budgetEntry) => [
            budgetEntry.budgetName,
            { ...budgetEntry },
          ])
        );
        return { value: null, summary: { budgets: fetched.value.length } };
      }),
      runSource("firecrawl", () =>
        collectPlatform({
          ...platformState("firecrawl"),
          fetchPlatform: () =>
            fetchFirecrawlUsage({
              apiKey: dependencies.firecrawlApiKey,
              fetchFn: dependencies.fetchFn,
            }),
        })
      ),
      runSource("browserless", () =>
        collectPlatform({
          ...platformState("browserless"),
          fetchPlatform: () =>
            fetchBrowserlessUsage({
              apiKey: dependencies.browserlessApiKey,
              fetchFn: dependencies.fetchFn,
            }),
        })
      ),
      runSource("e2b", () =>
        collectPlatform({
          ...platformState("e2b"),
          fetchPlatform: async () =>
            dependencies.listE2bSandboxStates === null
              ? { status: "not_configured" }
              : fetchE2bSandboxCounts({
                  listSandboxStates: dependencies.listE2bSandboxStates,
                }),
        })
      ),
      runSource("workos", () =>
        collectPlatform({
          ...platformState("workos"),
          fetchPlatform: async () =>
            dependencies.listWorkOSUsers === null
              ? { status: "not_configured" }
              : fetchWorkOSUsers({
                  listUsers: dependencies.listWorkOSUsers,
                  nowMs: now.getTime(),
                  mauLimit: dependencies.workosMauLimit,
                }),
        })
      ),
    ]);

  const sources = [
    identity.source,
    costExplorer.source,
    ecsInventory.source,
    alarms.source,
    budget.source,
    ...platforms.map((platform) => platform.source),
  ];
  const status = computeRunStatus(sources);
  await CostResource.finishCollectionRun({ id: runId, status, sources });

  await CostResource.deleteAwsFactsBefore(
    addDays(todayDay, -COST_FACT_RETENTION_DAYS)
  );
  await CostResource.deleteSnapshotsBefore(
    addDays(todayDay, -COST_SNAPSHOT_RETENTION_DAYS)
  );

  if (status !== "success") {
    logger.warn(
      {
        runId,
        status,
        failedSources: sources
          .filter((source) => source.status === "error")
          .map((source) => source.id),
      },
      "Cost collection finished with source errors"
    );
  }

  return { status, sources };
}
