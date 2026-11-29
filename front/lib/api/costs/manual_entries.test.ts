import { isManualCostPlatform } from "@app/lib/api/costs/platforms";
import type { Result } from "@app/types/shared/result";
import { describe, expect, it } from "vitest";

import {
  type CostManualEntryError,
  deleteCostManualEntry,
  upsertCostManualEntry,
} from "./manual_entries";

/**
 * These cases are refused before anything is written, so they touch no
 * database. The write path itself is covered by the route tests.
 */

const ENTRY = {
  userId: 1,
  platform: "hostinger",
  month: "2026-11-01",
  amountUsd: 12.99,
  originalAmount: 999,
  originalCurrency: "INR",
  note: "single-site plan",
};

const MANUAL_PLATFORMS = [
  "hostinger",
  "sendgrid",
  "novu",
  "razorpay",
  "zai",
  "deepseek",
];

const MEASURED_PLATFORMS = [
  "aws",
  "llm",
  "firecrawl",
  "browserless",
  "e2b",
  "workos",
];

function errorTypeOf(result: Result<unknown, CostManualEntryError>): string {
  if (result.isOk()) {
    throw new Error("expected the entry to be refused");
  }
  return result.error.type;
}

describe("manual cost entries: validation", () => {
  it("refuses a platform that does not exist", async () => {
    const result = await upsertCostManualEntry({
      ...ENTRY,
      platform: "not-a-platform",
    });

    expect(errorTypeOf(result)).toBe("unknown_platform");
  });

  it("refuses to hand-enter an amount for a platform that is measured", async () => {
    for (const platform of MEASURED_PLATFORMS) {
      const result = await upsertCostManualEntry({ ...ENTRY, platform });

      expect(errorTypeOf(result), platform).toBe("not_manual_platform");
    }
  });

  it("refuses a month that is not a calendar date", async () => {
    // "2026-02-30" and the non-leap "2026-02-29" have the right shape but are
    // not days; parsing them would silently roll over into March.
    for (const month of [
      "2026-13-01",
      "2026-11",
      "20261101",
      "2026-02-30",
      "2026-02-29",
      "",
    ]) {
      const result = await upsertCostManualEntry({ ...ENTRY, month });

      expect(errorTypeOf(result), JSON.stringify(month)).toBe("invalid_month");
    }
  });

  it("applies the same checks when removing an amount", async () => {
    expect(
      errorTypeOf(
        await deleteCostManualEntry({ platform: "nope", month: "2026-11-01" })
      )
    ).toBe("unknown_platform");
    expect(
      errorTypeOf(
        await deleteCostManualEntry({ platform: "hostinger", month: "soon" })
      )
    ).toBe("invalid_month");
  });

  it("knows exactly which platforms are meant to be entered by hand", () => {
    for (const platform of MANUAL_PLATFORMS) {
      expect(isManualCostPlatform(platform), platform).toBe(true);
    }
    for (const platform of MEASURED_PLATFORMS) {
      expect(isManualCostPlatform(platform), platform).toBe(false);
    }
  });
});
