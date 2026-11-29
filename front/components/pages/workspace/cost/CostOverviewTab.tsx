import { CostServiceTable } from "@app/components/pages/workspace/cost/CostServiceTable";
import { CostSpendChart } from "@app/components/pages/workspace/cost/CostSpendChart";
import {
  formatRatio,
  formatUsd,
  formatUsdCompact,
  formatUsdSigned,
} from "@app/components/pages/workspace/cost/format";
import type { GetCostDashboardResponseBody } from "@app/lib/api/costs/types";
import { cn, ValueCard } from "@uday-tt/sparkle";

interface CostOverviewTabProps {
  dashboard: GetCostDashboardResponseBody;
}

/** Budget usage above this share turns the progress bar to its warning colour. */
const BUDGET_WARNING_RATIO = 0.9;

function changeSummary(
  currentMicroUsd: number,
  previousMicroUsd: number,
  isComparable: boolean
): string {
  if (!isComparable) {
    return "No comparable previous period yet";
  }
  const changeMicroUsd = currentMicroUsd - previousMicroUsd;
  if (changeMicroUsd === 0) {
    return "Unchanged vs previous period";
  }
  return `${formatUsdSigned(changeMicroUsd)} vs previous period`;
}

/**
 * The answer-first tab: what Uday itself costs, what everything costs, what
 * credits hide, how the month is tracking against the budget, and where the
 * money goes by service.
 */
export function CostOverviewTab({ dashboard }: CostOverviewTabProps) {
  const { overview, period, currentAccountId } = dashboard;
  const {
    totals,
    totalsByAccount,
    previousTotals,
    monthToDate,
    runRate,
    budget,
  } = overview;

  const udaySpend =
    totalsByAccount.find((account) => account.isCurrentAccount) ?? null;
  const udayMonthSpend =
    overview.monthToDateByAccount.find((account) => account.isCurrentAccount) ??
    null;
  const udayShareOfUsage =
    udaySpend !== null && totals.usageMicroUsd > 0
      ? udaySpend.usageMicroUsd / totals.usageMicroUsd
      : null;
  const isPreviousPeriodCovered =
    period.previousCoveredDays >= period.coveredDays;

  const services = overview.services;
  const movers = services
    .map((service) => ({
      service: service.service,
      changeMicroUsd: service.usageMicroUsd - service.previousUsageMicroUsd,
    }))
    .filter((mover) => mover.changeMicroUsd !== 0)
    .sort((a, b) => Math.abs(b.changeMicroUsd) - Math.abs(a.changeMicroUsd))
    .slice(0, 4);

  const budgetRatio =
    budget !== null && budget.limitMicroUsd !== null && budget.limitMicroUsd > 0
      ? (budget.actualMicroUsd ?? 0) / budget.limitMicroUsd
      : null;
  const budgetForecastRatio =
    budget !== null &&
    budget.limitMicroUsd !== null &&
    budget.forecastMicroUsd !== null &&
    budget.limitMicroUsd > 0
      ? budget.forecastMicroUsd / budget.limitMicroUsd
      : null;

  return (
    <div className="flex flex-col gap-8 pb-8">
      <div className="grid grid-cols-1 gap-4 @sm:grid-cols-2 @3xl:grid-cols-5">
        <ValueCard
          title={`Uday account · ${period.days} days`}
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {udaySpend === null
                  ? "Not identified"
                  : formatUsd(udaySpend.usageMicroUsd)}
              </div>
              <div className="text-xs text-muted-foreground">
                {udaySpend === null
                  ? "The account the platform runs in could not be read."
                  : `${formatRatio(udayShareOfUsage)} of all usage`}
              </div>
            </div>
          }
        />
        <ValueCard
          title={`All accounts · ${period.days} days`}
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {formatUsd(totals.usageMicroUsd)}
              </div>
              <div className="text-xs text-muted-foreground">
                {changeSummary(
                  totals.usageMicroUsd,
                  previousTotals.usageMicroUsd,
                  isPreviousPeriodCovered
                )}
              </div>
            </div>
          }
        />
        <ValueCard
          title="Net after credits"
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {formatUsd(totals.netMicroUsd)}
              </div>
              <div className="text-xs text-muted-foreground">
                Credits applied {formatUsd(totals.creditMicroUsd)}
              </div>
            </div>
          }
        />
        <ValueCard
          title="This month so far"
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {formatUsd(monthToDate.usageMicroUsd)}
              </div>
              <div className="text-xs text-muted-foreground">
                Uday account{" "}
                {udayMonthSpend === null
                  ? "—"
                  : formatUsd(udayMonthSpend.usageMicroUsd)}
              </div>
            </div>
          }
        />
        <ValueCard
          title="Daily run-rate"
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {runRate === null
                  ? "—"
                  : `${formatUsd(runRate.totalMicroUsd)} / day`}
              </div>
              <div className="text-xs text-muted-foreground">
                {runRate === null
                  ? "Needs more days of data"
                  : `Uday ${formatUsd(runRate.udayMicroUsd)} · other ${formatUsd(runRate.otherMicroUsd)}`}
              </div>
            </div>
          }
        />
      </div>

      {budget !== null && (
        <section className="rounded-lg border border-border bg-background p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="heading-sm text-foreground">
              AWS budget this period
            </h3>
            <span className="text-xs text-muted-foreground">
              {budget.budgetName} · read {budget.asOfDay}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span className="text-2xl text-foreground">
              {formatUsd(budget.actualMicroUsd)}
            </span>
            <span className="text-muted-foreground">
              of {formatUsd(budget.limitMicroUsd)} ({formatRatio(budgetRatio)})
            </span>
            <span className="text-muted-foreground">
              AWS forecast {formatUsd(budget.forecastMicroUsd)}
              {budgetForecastRatio !== null && budgetForecastRatio >= 1 && (
                <span className="ml-1 text-red-500">· over budget</span>
              )}
            </span>
          </div>
          <div className="relative mt-3 h-2 w-full rounded bg-muted-background">
            <div
              className={cn(
                "h-full rounded",
                budgetRatio !== null && budgetRatio >= 1
                  ? "bg-red-500"
                  : budgetRatio !== null && budgetRatio >= BUDGET_WARNING_RATIO
                    ? "bg-warning-500"
                    : "bg-highlight-500"
              )}
              style={{
                width: `${Math.min((budgetRatio ?? 0) * 100, 100)}%`,
              }}
            />
            {budgetForecastRatio !== null && (
              <div
                className="absolute top-[-3px] h-3 w-0.5 rounded bg-foreground"
                style={{
                  left: `${Math.min(budgetForecastRatio * 100, 100)}%`,
                }}
              />
            )}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            Bar: spend so far. Marker: AWS's forecast for the period.
          </div>
        </section>
      )}

      <CostSpendChart dashboard={dashboard} />

      {isPreviousPeriodCovered && movers.length > 0 && (
        <section>
          <h3 className="heading-sm text-foreground">Biggest changes</h3>
          <ul className="mt-2 grid grid-cols-1 gap-2 @xl:grid-cols-2">
            {movers.map((mover) => (
              <li
                key={mover.service}
                className="flex items-baseline justify-between gap-3 rounded-lg border border-border px-3 py-2"
              >
                <span className="min-w-0 truncate text-foreground">
                  {mover.service}
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap",
                    mover.changeMicroUsd > 0
                      ? "text-red-500"
                      : "text-success-600"
                  )}
                >
                  {formatUsdSigned(mover.changeMicroUsd)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="heading-sm text-foreground">Spend by AWS service</h3>
        <p className="mb-3 text-xs text-muted-foreground">
          Gross usage, {period.startDay} to {period.endDay}
          {period.coveredDays < period.days &&
            ` (${period.coveredDays} of ${period.days} days have data)`}
          . Comparing with {period.previousStartDay} to {period.previousEndDay}.
        </p>
        <CostServiceTable
          services={services}
          currentAccountId={currentAccountId}
          isPreviousPeriodCovered={isPreviousPeriodCovered}
        />
      </section>

      <section>
        <h3 className="heading-sm text-foreground">Accounts</h3>
        <p className="mb-3 text-xs text-muted-foreground">
          The account the platform runs in is Uday's own; the rest is everything
          else in the same AWS organization.
        </p>
        <ul className="flex flex-col gap-2">
          {totalsByAccount.map((account) => (
            <li
              key={account.accountId}
              className="flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-lg border border-border px-3 py-2"
            >
              <span className="min-w-0 flex-1">
                <span className="heading-xs text-foreground">
                  {account.isCurrentAccount
                    ? "Uday account"
                    : (account.description ?? "Other account")}
                </span>
                <span className="ml-2 font-mono text-xs text-muted-foreground">
                  {account.accountId}
                </span>
              </span>
              <span className="text-foreground">
                usage {formatUsd(account.usageMicroUsd)}
              </span>
              <span className="text-muted-foreground">
                credits {formatUsd(account.creditMicroUsd)}
              </span>
              <span className="text-muted-foreground">
                net {formatUsdCompact(account.netMicroUsd)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
