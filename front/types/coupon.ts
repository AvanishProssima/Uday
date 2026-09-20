import { z } from "zod";

// "seat" — discounts the monthly seat subscription price at checkout.
// "credit_pool_top_up" — grants bonus AWU credits to the workspace credit pool.
// For a "credit_pool_top_up" coupon, `amount` is expressed directly in AWU
// credits (not in currency / cents), because AWU is a currency-independent unit.
// "free_access" — grants the workspace the plan in `planCode` for
// `durationDays` days, without payment. `amount` is unused (0).
export type CouponDiscountType = "seat" | "credit_pool_top_up" | "free_access";

// Context in which a coupon is being redeemed. Maps 1:1 to `CouponDiscountType`
// ("seat" coupons apply to the "subscription" context, "credit_pool_top_up"
// coupons to the "credits" / Top-Up context, "free_access" coupons to the
// standalone free-access redemption flow) but is named after the redemption
// flow rather than the discount mechanic.
export type CouponRedemptionContext =
  | "subscription"
  | "credits"
  | "free_access";

export type CouponRedemptionStatus =
  | "pending"
  | "failed"
  | "active"
  | "revoked";

export interface CouponType {
  sId: string;
  code: string;
  description: string | null;
  discountType: CouponDiscountType;
  amount: number;
  durationMonths: number | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  expirationDate: Date | null;
  archivedAt: Date | null;
  durationDays: number | null;
  planCode: string | null;
}

export interface CouponRedemptionType {
  sId: string;
  couponId: string;
  workspaceId: string;
  redeemedByUserId: string | null;
  redeemedAt: Date;
  metronomeCreditIds: string[];
  status: CouponRedemptionStatus;
}

export const CouponDiscountTypeSchema = z.enum([
  "seat",
  "credit_pool_top_up",
  "free_access",
]);

export const CreateCouponBodySchema = z
  .object({
    code: z.string().min(1).max(64),
    description: z.string().max(255).nullable(),
    discountType: CouponDiscountTypeSchema,
    amount: z.number().min(0),
    durationMonths: z.number().int().positive().nullable(),
    maxRedemptions: z.number().int().positive().nullable(),
    expirationDate: z.coerce.date().nullable(),
    durationDays: z.number().int().positive().nullable(),
    planCode: z.string().min(1).max(64).nullable(),
  })
  .superRefine((body, ctx) => {
    if (body.discountType === "free_access") {
      if (!body.durationDays || !body.planCode) {
        ctx.addIssue({
          code: "custom",
          message:
            "free_access coupons require durationDays and planCode (amount must be 0).",
        });
      }
      if (body.amount !== 0) {
        ctx.addIssue({
          code: "custom",
          message: "free_access coupons must have amount 0.",
        });
      }
      return;
    }
    if (
      (body.durationDays ?? null) !== null ||
      (body.planCode ?? null) !== null
    ) {
      ctx.addIssue({
        code: "custom",
        message: "durationDays and planCode only apply to free_access coupons.",
      });
    }
  });

export type CreateCouponBody = z.infer<typeof CreateCouponBodySchema>;
