import { PRO_PLAN_30_CODE, PRO_PLAN_120_CODE } from "@app/lib/plans/plan_codes";

/**
 * Prepaid credit packs (spec #251): one-time card purchases that grant the
 * pack's tier for a fixed window and land the pack's face value as prepaid
 * credits (micro-USD, 365-day validity, rolling over across packs).
 * Stripe-only by design — no Metronome anywhere in the pack flows.
 * (Superseded 2026-10: the payment rail is Razorpay, spec #333 — Stripe
 * no longer touches the pack flows.)
 */
export const CREDIT_PACK_CODES = ["PRO_PACK_30", "MAX_PACK_120"] as const;

export type CreditPackCode = (typeof CREDIT_PACK_CODES)[number];

export interface CreditPackDefinition {
  code: CreditPackCode;
  name: string;
  description: string;
  // LEGACY display-only (spec #333): no charging consumer remains — the
  // charge is amountInrPaise. Kept for the wallet/credits display until
  // the frontend rework (#337) decides its fate.
  priceMicroUsd: number;
  // Charge price in paise (₹2,499 → 249_900). The CHARGE is INR via
  // Razorpay (spec #333); the credits granted stay USD-micros (LLM usage
  // is USD-metered). Operator-confirmable defaults.
  amountInrPaise: number;
  // Credits granted equal the pack's face value.
  creditMicroUsd: number;
  // Backend-grantable plan activated for `durationDays` on payment.
  planCode: string;
  durationDays: number;
}

export const CREDIT_PACKS: readonly CreditPackDefinition[] = [
  {
    code: "PRO_PACK_30",
    name: "Pro Pack",
    description: "Pro tier for 30 days + $30 of credits",
    priceMicroUsd: 30_000_000,
    // DRILL-TEMPORARY (2026-11-14): ₹9 for the live Razorpay drill — revert
    // to 249_900 (₹2,499) before any customer workspace gets the flag.
    amountInrPaise: 900,
    creditMicroUsd: 30_000_000,
    planCode: PRO_PLAN_30_CODE,
    durationDays: 30,
  },
  {
    code: "MAX_PACK_120",
    name: "Max Pack",
    description: "Max tier for 30 days + $120 of credits",
    priceMicroUsd: 120_000_000,
    amountInrPaise: 999_900,
    creditMicroUsd: 120_000_000,
    planCode: PRO_PLAN_120_CODE,
    durationDays: 30,
  },
];

export function getCreditPackByCode(code: string): CreditPackDefinition | null {
  return CREDIT_PACKS.find((p) => p.code === code) ?? null;
}
