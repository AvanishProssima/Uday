/**
 * Facts worth showing under a Platforms-ledger row, in words. Pure: the same
 * dashboard payload must describe itself identically in the tab and in tests.
 */

import {
  formatCount,
  formatUsd,
} from "@app/components/pages/workspace/cost/format";

import type { CostDashboardPlatform } from "@app/lib/api/costs/types";
import { assertNeverAndIgnore } from "@app/types/shared/utils/assert_never";
import { isNumber } from "@app/types/shared/utils/general";

/** How many payload fields preview inline, and how long the preview may run. */
const PAYLOAD_PREVIEW_FIELDS = 6;
const PAYLOAD_PREVIEW_MAX_LENGTH = 240;

export function describeDetails(platform: CostDashboardPlatform): string[] {
  const details = platform.details;
  // The payload is stringly-typed by design (each adapter keeps what its API
  // returns); every numeric fact goes through this one guard instead of ten.
  const numOf = (key: string): number | null =>
    isNumber(details[key]) ? details[key] : null;
  switch (platform.id) {
    case "aws":
      return [
        `Uday account ${formatUsd(numOf("udayUsageMicroUsd"))} · other accounts ${formatUsd(
          numOf("otherAccountsUsageMicroUsd")
        )} this period`,
      ];
    case "llm":
      return [
        `${formatCount(numOf("runs"))} model runs · ${formatCount(
          numOf("promptTokens")
        )} prompt tokens this period`,
      ];
    case "firecrawl":
      return [
        `${formatCount(
          numOf("remainingCredits")
        )} credits remaining of a plan of ${formatCount(numOf("planCredits"))}`,
      ];
    case "e2b":
      return [
        `${formatCount(numOf("runningSandboxes"))} running sandboxes · ${formatCount(
          numOf("pausedSandboxes")
        )} paused`,
      ];
    case "workos":
      return [
        `${formatCount(numOf("users"))} users · ${formatCount(
          numOf("monthlyActiveUsers")
        )} monthly active`,
      ];
    case "browserless": {
      // A recognized read renders through its quota bar; only the
      // shape-not-recognized outcome owes the operator an explanation.
      if (details.shapeRecognized !== false) {
        return [];
      }
      const payloadPreview = Object.entries(details)
        .filter(([key]) => key !== "shapeRecognized")
        .slice(0, PAYLOAD_PREVIEW_FIELDS)
        .map(([key, value]) => `${key}: ${value}`)
        .join(", ");
      const truncated =
        payloadPreview.length > PAYLOAD_PREVIEW_MAX_LENGTH
          ? `${payloadPreview.slice(0, PAYLOAD_PREVIEW_MAX_LENGTH)}…`
          : payloadPreview;
      return [
        "Usage received — response shape not recognized",
        ...(truncated.length > 0
          ? [`Payload kept for inspection: ${truncated}`]
          : []),
      ];
    }
    // Manual platforms owe no facts line: their row is the entered amount.
    case "hostinger":
    case "sendgrid":
    case "novu":
    case "razorpay":
    case "zai":
    case "deepseek":
      return [];
    default: {
      // Unreachable for every platform id the server defines today; if it
      // ever runs, the id is one the server added and this build does not
      // know — ignore rather than crash (client-side, API-owned data).
      assertNeverAndIgnore(platform.id);
      return [];
    }
  }
}
