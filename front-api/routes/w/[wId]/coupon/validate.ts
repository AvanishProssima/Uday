import { CouponRedemptionResource } from "@app/lib/resources/coupon_redemption_resource";
import { CouponResource } from "@app/lib/resources/coupon_resource";
import { assertNever } from "@app/types/shared/utils/assert_never";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureHasWorkspacePermission } from "@front-api/middlewares/ensure_role";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

export type { GetCouponValidateResponseBody } from "@app/lib/resources/coupon_resource";

const GetCouponValidateQuerySchema = z.object({
  code: z.string(),
  // Redemption context the coupon is being validated for. Defaults to
  // "subscription" so existing callers (checkout) keep their behaviour.
  context: z.enum(["subscription", "credits", "free_access"]).optional(),
});

// Mounted at /api/w/:wId/coupon/validate.
const app = workspaceApp();

function getWrongCouponTypeMessage(
  context: "subscription" | "credits" | "free_access"
) {
  switch (context) {
    case "credits":
      return "This coupon cannot be used for credit top-ups.";
    case "free_access":
      return "This coupon cannot be used for free access.";
    case "subscription":
      return "This coupon cannot be used for subscriptions.";
    default:
      return assertNever(context);
  }
}

/** @ignoreswagger */
app.get(
  "/",
  validate("query", GetCouponValidateQuerySchema),
  ensureHasWorkspacePermission(
    "admin",
    "billing",
    "You need billing access to manage billing settings, invoices, and payment methods."
  ),
  async (ctx) => {
    const auth = ctx.get("auth");

    const { code, context = "subscription" } = ctx.req.valid("query");

    const coupon = await CouponResource.findByCode(code);
    if (!coupon) {
      return apiError(ctx, {
        status_code: 404,
        api_error: {
          type: "coupon_not_found",
          message: "Coupon not found.",
        },
      });
    }

    const validationResult = coupon.validateRedemptionForContext(context);
    if (validationResult.isErr()) {
      const { code: errorCode } = validationResult.error;
      const message =
        errorCode === "wrong_coupon_type"
          ? getWrongCouponTypeMessage(context)
          : `Coupon is not redeemable: ${errorCode}.`;
      return apiError(ctx, {
        status_code: 400,
        api_error: {
          type: "coupon_not_redeemable",
          message,
        },
      });
    }

    const existingRedemption =
      await CouponRedemptionResource.findActiveOrPendingByCouponAndWorkspace(
        auth,
        { coupon }
      );
    if (existingRedemption) {
      return apiError(ctx, {
        status_code: 400,
        api_error: {
          type: "coupon_already_redeemed",
          message: "This coupon has already been redeemed by this workspace.",
        },
      });
    }

    return ctx.json({ coupon: coupon.toJSON() });
  }
);

export default app;
