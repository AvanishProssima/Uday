import {
  COST_PLATFORMS,
  isManualCostPlatform,
} from "@app/lib/api/costs/platforms";
import { formatUtcDay, parseUtcDay } from "@app/lib/api/costs/time";
import type { CostManualEntryRow } from "@app/lib/resources/cost_resource";
import { CostResource } from "@app/lib/resources/cost_resource";
import type { CostPlatformIdType } from "@app/types/cost";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";

/**
 * Operator-entered monthly platform amounts for the Cost & Architecture
 * dashboard (spec #505): the only data in it that a person writes by hand.
 */

const PLATFORM_IDS: ReadonlySet<string> = new Set(
  COST_PLATFORMS.map((platform) => platform.id)
);

function isCostPlatformId(value: string): value is CostPlatformIdType {
  return PLATFORM_IDS.has(value);
}

/** `YYYY-MM-DD` naming a real calendar day; any day of the month is accepted. */
function isDayString(value: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) {
    return false;
  }
  // "2026-02-30" has the right shape but is not a day: parsing would roll it
  // over to March, so a day only counts if it parses back to itself.
  return formatUtcDay(parseUtcDay(value)) === value;
}

export type CostManualEntryErrorType =
  | "unknown_platform"
  | "not_manual_platform"
  | "invalid_month";

export class CostManualEntryError extends Error {
  constructor(
    readonly type: CostManualEntryErrorType,
    message: string
  ) {
    super(message);
    this.name = "CostManualEntryError";
  }
}

function validate({
  platform,
  month,
}: {
  platform: string;
  month: string;
}): Result<CostPlatformIdType, CostManualEntryError> {
  if (!isCostPlatformId(platform)) {
    return new Err(
      new CostManualEntryError(
        "unknown_platform",
        `Unknown platform: ${platform}`
      )
    );
  }
  if (!isManualCostPlatform(platform)) {
    return new Err(
      new CostManualEntryError(
        "not_manual_platform",
        `${platform} is not a platform with operator-entered amounts`
      )
    );
  }
  if (!isDayString(month)) {
    return new Err(
      new CostManualEntryError(
        "invalid_month",
        "month must be a YYYY-MM-DD date"
      )
    );
  }
  return new Ok(platform);
}

/**
 * Save one platform's amount for one calendar month. Any day of the month is
 * accepted and rounded down to the month's first day, so the ledger holds one
 * amount per platform per month. Saving again replaces the amount.
 */
export async function upsertCostManualEntry({
  userId,
  platform,
  month,
  amountUsd,
  originalAmount,
  originalCurrency,
  note,
}: {
  userId: number;
  platform: string;
  month: string;
  /** The monthly amount in USD. */
  amountUsd: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  note: string | null;
}): Promise<Result<CostManualEntryRow, CostManualEntryError>> {
  const validated = validate({ platform, month });
  if (validated.isErr()) {
    return validated;
  }
  return new Ok(
    await CostResource.upsertManualEntry({
      platform: validated.value,
      month: `${month.slice(0, 7)}-01`,
      amountMicroUsd: Math.round(amountUsd * 1_000_000),
      originalAmount,
      originalCurrency,
      note,
      userId,
    })
  );
}

/** Remove one platform's amount for one calendar month. */
export async function deleteCostManualEntry({
  platform,
  month,
}: {
  platform: string;
  month: string;
}): Promise<Result<boolean, CostManualEntryError>> {
  const validated = validate({ platform, month });
  if (validated.isErr()) {
    return validated;
  }
  return new Ok(
    await CostResource.deleteManualEntry({
      platform: validated.value,
      month: `${month.slice(0, 7)}-01`,
    })
  );
}
