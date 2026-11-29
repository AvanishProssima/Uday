import type { CostExplorerReader } from "@app/lib/api/costs/aws_clients";
import {
  awsSourceError,
  type CostAwsError,
} from "@app/lib/api/costs/aws_errors";
import type { CostAwsFactRow } from "@app/lib/resources/cost_resource";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import {
  GetCostAndUsageCommand,
  type GetCostAndUsageCommandInput,
  type GetCostAndUsageCommandOutput,
  type Group,
} from "@aws-sdk/client-cost-explorer";

/**
 * Cost Explorer facts for the Cost & Architecture dashboard (spec #505).
 *
 * The API allows at most two group-by dimensions per request, so usage is
 * fetched in two shapes:
 *  1. LINKED_ACCOUNT x RECORD_TYPE, unfiltered — the usage / credit / tax /
 *     refund split per account per day, plus the account descriptions;
 *  2. per account, SERVICE x USAGE_TYPE filtered to the `Usage` record type —
 *     the rows the service breakdown and the architecture map are built from.
 *
 * Every request costs $0.01, so callers keep the window short (three days for a
 * routine refresh) and this module never retries a page on its own: the SDK's
 * built-in retry handles throttling.
 */

// A hard stop on pagination: a routine refresh is one page per query, a 62-day
// backfill three. Hitting this means the request shape is wrong, not that more
// pages should be read.
const MAX_PAGES_PER_QUERY = 40;

/** The empty string marks a dimension a row was not grouped by. */
export const UNGROUPED_DIMENSION = "";

export type CostExplorerAccount = {
  id: string;
  /** The account's description as AWS reports it (often the account name). */
  description: string | null;
};

export type CostExplorerFacts = {
  facts: CostAwsFactRow[];
  accounts: CostExplorerAccount[];
  /** Cost Explorer requests issued — the collector's own bill. */
  requestCount: number;
};

type PageRunner = (
  client: CostExplorerReader,
  input: GetCostAndUsageCommandInput
) => Promise<Result<GetCostAndUsageCommandOutput[], CostAwsError>>;

/**
 * Read every page of one Cost Explorer query. Pages are requested one at a
 * time: GetCostAndUsage is limited to one request per second.
 */
const runCostExplorerQuery: PageRunner = async (client, input) => {
  const pages: GetCostAndUsageCommandOutput[] = [];
  let nextPageToken: string | undefined;
  try {
    do {
      const page = await client.send(
        new GetCostAndUsageCommand(
          nextPageToken ? { ...input, NextPageToken: nextPageToken } : input
        )
      );
      pages.push(page);
      nextPageToken = page.NextPageToken;
    } while (nextPageToken !== undefined && pages.length < MAX_PAGES_PER_QUERY);
  } catch (err) {
    return new Err(awsSourceError("cost_explorer", err));
  }
  return new Ok(pages);
};

/** Cost Explorer returns amounts as decimal strings in the metric's unit. */
function amountStringToMicroUsd(amount: string | undefined): number {
  const dollars = Number(amount ?? "0");
  return Number.isFinite(dollars) ? Math.round(dollars * 1_000_000) : 0;
}

function factKey(fact: {
  day: string;
  linkedAccount: string;
  recordType: string;
  service: string;
  usageType: string;
}): string {
  return [
    fact.day,
    fact.linkedAccount,
    fact.recordType,
    fact.service,
    fact.usageType,
  ].join("|");
}

/**
 * Accumulate Cost Explorer groups into one fact per natural key. The same
 * (day, key) pair can arrive on more than one page or in more than one group, so
 * amounts and quantities are summed and `estimated` is OR-ed.
 */
class FactAccumulator {
  private readonly facts = new Map<string, CostAwsFactRow>();

  add(fact: CostAwsFactRow): void {
    const key = factKey(fact);
    const existing = this.facts.get(key);
    if (existing === undefined) {
      this.facts.set(key, { ...fact });
      return;
    }
    this.facts.set(key, {
      ...existing,
      amountMicroUsd: existing.amountMicroUsd + fact.amountMicroUsd,
      usageQuantity:
        existing.usageQuantity === null && fact.usageQuantity === null
          ? null
          : (existing.usageQuantity ?? 0) + (fact.usageQuantity ?? 0),
      estimated: existing.estimated || fact.estimated,
    });
  }

  list(): CostAwsFactRow[] {
    return [...this.facts.values()];
  }
}

function forEachGroup(
  pages: GetCostAndUsageCommandOutput[],
  visit: (params: {
    day: string;
    keys: string[];
    group: Group;
    estimated: boolean;
  }) => void
): void {
  for (const page of pages) {
    for (const result of page.ResultsByTime ?? []) {
      const day = result.TimePeriod?.Start;
      if (day === undefined) {
        continue;
      }
      for (const group of result.Groups ?? []) {
        const keys = group.Keys ?? [];
        if (keys.length === 2) {
          visit({ day, keys, group, estimated: result.Estimated === true });
        }
      }
    }
  }
}

function readAccounts(
  pages: GetCostAndUsageCommandOutput[]
): CostExplorerAccount[] {
  const accountsById = new Map<string, CostExplorerAccount>();
  for (const page of pages) {
    for (const attribute of page.DimensionValueAttributes ?? []) {
      if (attribute.Value !== undefined && !accountsById.has(attribute.Value)) {
        accountsById.set(attribute.Value, {
          id: attribute.Value,
          description: attribute.Attributes?.description ?? null,
        });
      }
    }
  }
  return [...accountsById.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Collect every Cost Explorer fact from `startDay` up to but excluding
 * `endDayExclusive` (UTC days).
 */
export async function fetchCostExplorerFacts({
  client,
  startDay,
  endDayExclusive,
}: {
  client: CostExplorerReader;
  startDay: string;
  endDayExclusive: string;
}): Promise<Result<CostExplorerFacts, CostAwsError>> {
  const timePeriod = { Start: startDay, End: endDayExclusive };
  const accumulator = new FactAccumulator();

  // 1. The usage / credit / tax / refund split per account, unfiltered.
  const recordTypePages = await runCostExplorerQuery(client, {
    TimePeriod: timePeriod,
    Granularity: "DAILY",
    Metrics: ["UnblendedCost"],
    GroupBy: [
      { Type: "DIMENSION", Key: "LINKED_ACCOUNT" },
      { Type: "DIMENSION", Key: "RECORD_TYPE" },
    ],
  });
  if (recordTypePages.isErr()) {
    return new Err(recordTypePages.error);
  }
  let requestCount = recordTypePages.value.length;
  const accounts = readAccounts(recordTypePages.value);
  forEachGroup(recordTypePages.value, ({ day, keys, group, estimated }) => {
    accumulator.add({
      day,
      linkedAccount: keys[0],
      service: UNGROUPED_DIMENSION,
      usageType: UNGROUPED_DIMENSION,
      recordType: keys[1],
      amountMicroUsd: amountStringToMicroUsd(
        group.Metrics?.UnblendedCost?.Amount
      ),
      usageQuantity: null,
      usageUnit: null,
      estimated,
    });
  });

  // 2. Service x usage type per account, usage only. Sequential: one Cost
  //    Explorer request at a time, and the number of accounts is not static.
  for (const account of accounts) {
    const usagePages = await runCostExplorerQuery(client, {
      TimePeriod: timePeriod,
      Granularity: "DAILY",
      Metrics: ["UnblendedCost", "UsageQuantity"],
      Filter: {
        And: [
          { Dimensions: { Key: "LINKED_ACCOUNT", Values: [account.id] } },
          { Dimensions: { Key: "RECORD_TYPE", Values: ["Usage"] } },
        ],
      },
      GroupBy: [
        { Type: "DIMENSION", Key: "SERVICE" },
        { Type: "DIMENSION", Key: "USAGE_TYPE" },
      ],
    });
    if (usagePages.isErr()) {
      return new Err(usagePages.error);
    }
    requestCount += usagePages.value.length;
    forEachGroup(usagePages.value, ({ day, keys, group, estimated }) => {
      accumulator.add({
        day,
        linkedAccount: account.id,
        service: keys[0],
        usageType: keys[1],
        recordType: "Usage",
        amountMicroUsd: amountStringToMicroUsd(
          group.Metrics?.UnblendedCost?.Amount
        ),
        usageQuantity: Number(group.Metrics?.UsageQuantity?.Amount ?? "0"),
        usageUnit: group.Metrics?.UsageQuantity?.Unit ?? null,
        estimated,
      });
    });
  }

  return new Ok({ facts: accumulator.list(), accounts, requestCount });
}
