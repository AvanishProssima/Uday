import { addDays, diffDays, listDays } from "@app/lib/api/costs/time";
import type {
  CostDailyPoint,
  CostRecordTypeSplit,
  CostRunRate,
  CostServiceSpend,
} from "@app/lib/api/costs/types";
import type { CostAwsFactRow } from "@app/lib/resources/cost_resource";

/**
 * Pure aggregation over stored Cost Explorer facts (spec #505): period totals,
 * the daily series, spend per service with period-over-period change, and the
 * run-rate. No database, no clock: everything is a function of the rows it is
 * given and explicit day boundaries, which is what makes it testable.
 */

/** Days the run-rate averages over. */
export const RUN_RATE_DAYS = 7;

/** Fewer covered days than this and no run-rate is claimed. */
export const RUN_RATE_MIN_COVERED_DAYS = 4;

export const ZERO_RECORD_TYPE_SPLIT: CostRecordTypeSplit = Object.freeze({
  usageMicroUsd: 0,
  creditMicroUsd: 0,
  taxMicroUsd: 0,
  refundMicroUsd: 0,
  otherMicroUsd: 0,
  netMicroUsd: 0,
});

export type CostAccount = {
  accountId: string;
  description: string | null;
  isCurrentAccount: boolean;
};

/** True for the account × record-type rows: the usage / credit / tax split. */
export function isRecordTypeRow(fact: CostAwsFactRow): boolean {
  return fact.service === "" && fact.usageType === "";
}

/** True for the service × usage-type rows: where the usage comes from. */
export function isDetailRow(fact: CostAwsFactRow): boolean {
  return fact.recordType === "Usage" && fact.service !== "";
}

function isWithin(
  fact: CostAwsFactRow,
  startDay: string,
  endDay: string
): boolean {
  return fact.day >= startDay && fact.day <= endDay;
}

function withNet(
  split: Omit<CostRecordTypeSplit, "netMicroUsd">
): CostRecordTypeSplit {
  return {
    ...split,
    netMicroUsd:
      split.usageMicroUsd +
      split.creditMicroUsd +
      split.taxMicroUsd +
      split.refundMicroUsd +
      split.otherMicroUsd,
  };
}

function addRecordType(
  split: Omit<CostRecordTypeSplit, "netMicroUsd">,
  recordType: string,
  amountMicroUsd: number
): Omit<CostRecordTypeSplit, "netMicroUsd"> {
  switch (recordType) {
    case "Usage":
      return { ...split, usageMicroUsd: split.usageMicroUsd + amountMicroUsd };
    case "Credit":
      return {
        ...split,
        creditMicroUsd: split.creditMicroUsd + amountMicroUsd,
      };
    case "Tax":
      return { ...split, taxMicroUsd: split.taxMicroUsd + amountMicroUsd };
    case "Refund":
      return {
        ...split,
        refundMicroUsd: split.refundMicroUsd + amountMicroUsd,
      };
    default:
      return { ...split, otherMicroUsd: split.otherMicroUsd + amountMicroUsd };
  }
}

const ZERO_SPLIT = {
  usageMicroUsd: 0,
  creditMicroUsd: 0,
  taxMicroUsd: 0,
  refundMicroUsd: 0,
  otherMicroUsd: 0,
};

/** Sum record-type rows into the usage / credit / tax / refund split. */
export function summarizeRecordTypes(
  facts: readonly CostAwsFactRow[]
): CostRecordTypeSplit {
  return withNet(
    facts.reduce(
      (split, fact) =>
        isRecordTypeRow(fact)
          ? addRecordType(split, fact.recordType, fact.amountMicroUsd)
          : split,
      ZERO_SPLIT
    )
  );
}

/**
 * Spend per account over [startDay, endDay], one entry per known account (zero
 * when an account has no rows), followed by any account that has rows but is
 * not in `accounts`.
 */
export function summarizeByAccount({
  facts,
  accounts,
  startDay,
  endDay,
}: {
  facts: readonly CostAwsFactRow[];
  accounts: readonly CostAccount[];
  startDay: string;
  endDay: string;
}) {
  const rowsByAccount = new Map<string, CostAwsFactRow[]>();
  for (const fact of facts) {
    if (isRecordTypeRow(fact) && isWithin(fact, startDay, endDay)) {
      const rows = rowsByAccount.get(fact.linkedAccount);
      if (rows === undefined) {
        rowsByAccount.set(fact.linkedAccount, [fact]);
      } else {
        rows.push(fact);
      }
    }
  }
  const knownIds = new Set(accounts.map((account) => account.accountId));
  const unknownAccounts: CostAccount[] = [
    ...new Set(
      facts
        .filter(isRecordTypeRow)
        .map((fact) => fact.linkedAccount)
        .filter((accountId) => !knownIds.has(accountId))
    ),
  ]
    .sort()
    .map((accountId) => ({
      accountId,
      description: null,
      isCurrentAccount: false,
    }));

  return [...accounts, ...unknownAccounts].map((account) => ({
    accountId: account.accountId,
    description: account.description,
    isCurrentAccount: account.isCurrentAccount,
    ...summarizeRecordTypes(rowsByAccount.get(account.accountId) ?? []),
  }));
}

/** One point per day of [startDay, endDay], days without rows included. */
export function buildDailySeries({
  facts,
  accounts,
  startDay,
  endDay,
}: {
  facts: readonly CostAwsFactRow[];
  accounts: readonly CostAccount[];
  startDay: string;
  endDay: string;
}): CostDailyPoint[] {
  const recordTypeFactsByDay = new Map<string, CostAwsFactRow[]>();
  for (const fact of facts) {
    if (isRecordTypeRow(fact) && isWithin(fact, startDay, endDay)) {
      const rows = recordTypeFactsByDay.get(fact.day);
      if (rows === undefined) {
        recordTypeFactsByDay.set(fact.day, [fact]);
      } else {
        rows.push(fact);
      }
    }
  }
  return listDays(startDay, endDay).map((day) => {
    const factsOfDay = recordTypeFactsByDay.get(day) ?? [];
    const dayAccounts = summarizeByAccount({
      facts: factsOfDay,
      accounts,
      startDay: day,
      endDay: day,
    });
    return {
      day,
      accounts: dayAccounts,
      totals: summarizeRecordTypes(factsOfDay),
    };
  });
}

/**
 * Gross usage per AWS service over the period and over the previous period of
 * equal length, largest first.
 */
export function buildServiceSpend({
  facts,
  startDay,
  endDay,
  previousStartDay,
  previousEndDay,
}: {
  facts: readonly CostAwsFactRow[];
  startDay: string;
  endDay: string;
  previousStartDay: string;
  previousEndDay: string;
}): CostServiceSpend[] {
  const usageByKey = new Map<string, number>();
  const previousByKey = new Map<string, number>();
  const accountUsageByKey = new Map<string, number>();

  for (const fact of facts) {
    if (!isDetailRow(fact)) {
      continue;
    }
    const key = `${fact.linkedAccount}|${fact.service}`;
    if (isWithin(fact, startDay, endDay)) {
      usageByKey.set(
        fact.service,
        (usageByKey.get(fact.service) ?? 0) + fact.amountMicroUsd
      );
      accountUsageByKey.set(
        key,
        (accountUsageByKey.get(key) ?? 0) + fact.amountMicroUsd
      );
    }
    if (isWithin(fact, previousStartDay, previousEndDay)) {
      previousByKey.set(
        fact.service,
        (previousByKey.get(fact.service) ?? 0) + fact.amountMicroUsd
      );
    }
  }

  const accountIds = [
    ...new Set([...accountUsageByKey.keys()].map((key) => key.split("|")[0])),
  ];
  return [...usageByKey.keys()]
    .map((service) => ({
      service,
      usageMicroUsd: usageByKey.get(service) ?? 0,
      previousUsageMicroUsd: previousByKey.get(service) ?? 0,
      accounts: accountIds
        .map((accountId) => ({
          accountId,
          usageMicroUsd: accountUsageByKey.get(`${accountId}|${service}`) ?? 0,
        }))
        .filter((account) => account.usageMicroUsd !== 0),
    }))
    .sort(
      (a, b) =>
        b.usageMicroUsd - a.usageMicroUsd || a.service.localeCompare(b.service)
    );
}

/**
 * Average gross usage per day over the `RUN_RATE_DAYS` days that end the day
 * before `endDay`: the newest day is left out because Cost Explorer's data for
 * it is still arriving. Null when too few of those days have data.
 */
export function computeRunRate({
  series,
  endDay,
}: {
  series: readonly CostDailyPoint[];
  endDay: string;
}): CostRunRate | null {
  const firstDay = addDays(endDay, -RUN_RATE_DAYS);
  const lastDay = addDays(endDay, -1);
  const points = series.filter(
    (point) => point.day >= firstDay && point.day <= lastDay
  );
  const coveredDays = points.filter(
    (point) =>
      point.totals.usageMicroUsd !== 0 || point.totals.creditMicroUsd !== 0
  ).length;
  if (coveredDays < RUN_RATE_MIN_COVERED_DAYS) {
    return null;
  }
  const sum = (pick: (point: CostDailyPoint) => number): number =>
    points.reduce((total, point) => total + pick(point), 0);
  return {
    udayMicroUsd: Math.round(
      sum((point) =>
        point.accounts
          .filter((account) => account.isCurrentAccount)
          .reduce((total, account) => total + account.usageMicroUsd, 0)
      ) / coveredDays
    ),
    otherMicroUsd: Math.round(
      sum((point) =>
        point.accounts
          .filter((account) => !account.isCurrentAccount)
          .reduce((total, account) => total + account.usageMicroUsd, 0)
      ) / coveredDays
    ),
    totalMicroUsd: Math.round(
      sum((point) => point.totals.usageMicroUsd) / coveredDays
    ),
    firstDay,
    lastDay,
  };
}

/**
 * The period the dashboard shows and the one it is compared with. The period
 * ends on the newest day that has data, never on "today" (whose data has not
 * arrived). `fetchSinceDay` is the earliest day the caller must load.
 * Pure.
 */
export function computePeriod({
  days,
  latestDataDay,
  todayDay,
}: {
  days: number;
  latestDataDay: string | null;
  todayDay: string;
}): {
  startDay: string;
  endDay: string;
  previousStartDay: string;
  previousEndDay: string;
  fetchSinceDay: string;
} {
  const endDay = latestDataDay ?? addDays(todayDay, -1);
  const startDay = addDays(endDay, -(days - 1));
  const previousEndDay = addDays(startDay, -1);
  const previousStartDay = addDays(previousEndDay, -(days - 1));
  return {
    startDay,
    endDay,
    previousStartDay,
    previousEndDay,
    fetchSinceDay: previousStartDay,
  };
}

/** How many days of [startDay, endDay] have at least one record-type row. */
export function countCoveredDays({
  series,
  startDay,
  endDay,
}: {
  series: readonly CostDailyPoint[];
  startDay: string;
  endDay: string;
}): number {
  return series.filter(
    (point) =>
      point.day >= startDay &&
      point.day <= endDay &&
      (point.totals.usageMicroUsd !== 0 || point.totals.creditMicroUsd !== 0)
  ).length;
}

/** Number of days in [startDay, endDay], both inclusive. */
export function periodLengthDays(startDay: string, endDay: string): number {
  return diffDays(startDay, endDay) + 1;
}
