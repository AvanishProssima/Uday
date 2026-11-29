import type { BudgetReader } from "@app/lib/api/costs/aws_clients";
import {
  awsSourceError,
  type CostAwsError,
} from "@app/lib/api/costs/aws_errors";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import {
  type Budget,
  DescribeBudgetsCommand,
  type Spend,
} from "@aws-sdk/client-budgets";

/**
 * The account's cost budgets straight from AWS Budgets (spec #505). Read-only.
 * The budget limit is read rather than configured so the dashboard can never
 * disagree with the budget alerts the operator already receives.
 */

const BUDGETS_PAGE_SIZE = 100;

// A hard stop on pagination; an account has a handful of budgets.
const MAX_PAGES = 10;

export type BudgetSnapshot = {
  budgetName: string;
  timeUnit: string;
  limitMicroUsd: number | null;
  actualMicroUsd: number | null;
  forecastMicroUsd: number | null;
  includesCredit: boolean;
  /** ISO date of the start of the budget's current period, if reported. */
  periodStart: string | null;
  periodEnd: string | null;
};

/** Budget amounts are decimal strings; only USD budgets are converted. */
function toMicroUsd(spend: Spend | undefined): number | null {
  if (spend?.Amount === undefined || spend.Unit !== "USD") {
    return null;
  }
  const dollars = Number(spend.Amount);
  return Number.isFinite(dollars) ? Math.round(dollars * 1_000_000) : null;
}

function toBudgetSnapshot(budget: Budget): BudgetSnapshot | null {
  if (budget.BudgetName === undefined) {
    return null;
  }
  return {
    budgetName: budget.BudgetName,
    timeUnit: budget.TimeUnit ?? "",
    limitMicroUsd: toMicroUsd(budget.BudgetLimit),
    actualMicroUsd: toMicroUsd(budget.CalculatedSpend?.ActualSpend),
    forecastMicroUsd: toMicroUsd(budget.CalculatedSpend?.ForecastedSpend),
    includesCredit: budget.CostTypes?.IncludeCredit === true,
    periodStart: budget.TimePeriod?.Start?.toISOString().slice(0, 10) ?? null,
    periodEnd: budget.TimePeriod?.End?.toISOString().slice(0, 10) ?? null,
  };
}

/** Every cost budget (not usage or RI budgets) of `accountId`. */
export async function fetchCostBudgets(
  client: BudgetReader,
  accountId: string
): Promise<Result<BudgetSnapshot[], CostAwsError>> {
  const budgets: BudgetSnapshot[] = [];
  try {
    let nextToken: string | undefined;
    let pageCount = 0;
    do {
      const page = await client.send(
        new DescribeBudgetsCommand(
          nextToken
            ? {
                AccountId: accountId,
                MaxResults: BUDGETS_PAGE_SIZE,
                NextToken: nextToken,
              }
            : { AccountId: accountId, MaxResults: BUDGETS_PAGE_SIZE }
        )
      );
      for (const budget of page.Budgets ?? []) {
        if (budget.BudgetType !== "COST") {
          continue;
        }
        const snapshot = toBudgetSnapshot(budget);
        if (snapshot !== null) {
          budgets.push(snapshot);
        }
      }
      nextToken = page.NextToken;
      pageCount += 1;
    } while (nextToken !== undefined && pageCount < MAX_PAGES);
  } catch (err) {
    return new Err(awsSourceError("budget", err));
  }
  return new Ok(
    budgets.sort((a, b) => a.budgetName.localeCompare(b.budgetName))
  );
}
