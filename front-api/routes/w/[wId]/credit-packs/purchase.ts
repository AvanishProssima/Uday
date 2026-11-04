import { purchaseCreditPack } from "@app/lib/credits/packs";
import { CREDIT_PACK_CODES, CREDIT_PACKS } from "@app/lib/plans/credit_packs";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureHasWorkspacePermission } from "@front-api/middlewares/ensure_role";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// `GET /` lists the purchasable packs; `POST /` creates a hosted Razorpay
// payment link (INR) for the pack — the UI opens paymentUrl; the signed
// payment_link.paid webhook grants wallet + tier.
const app = workspaceApp();

/** @ignoreswagger */
app.get(
  "/",
  ensureHasWorkspacePermission(
    "admin",
    "billing",
    "You need billing access to manage prepaid packs."
  ),
  async (ctx) => {
    return ctx.json({ packs: CREDIT_PACKS });
  }
);

const PostCreditPackPurchaseBodySchema = z.object({
  packCode: z.enum(CREDIT_PACK_CODES),
});

/** @ignoreswagger */
app.post(
  "/",
  ensureHasWorkspacePermission(
    "admin",
    "billing",
    "You need billing access to manage prepaid packs."
  ),
  validate("json", PostCreditPackPurchaseBodySchema),
  async (ctx) => {
    const auth = ctx.get("auth");
    const { packCode } = ctx.req.valid("json");

    const result = await purchaseCreditPack({ auth, packCode });
    if (result.isErr()) {
      const err = result.error;
      switch (err.code) {
        case "pack_not_found":
          return apiError(ctx, {
            status_code: 400,
            api_error: {
              type: "invalid_request_error",
              message: "Unknown pack.",
            },
          });
        case "payments_disabled":
          return apiError(ctx, {
            status_code: 400,
            api_error: {
              type: "invalid_request_error",
              message: "Pack purchases are not enabled for this workspace.",
            },
          });
        case "payment_error":
          return apiError(ctx, {
            status_code: 502,
            api_error: {
              type: "service_unavailable",
              message: err.message,
            },
          });
      }
    }

    return ctx.json({
      paymentId: result.value.paymentId,
      // Hosted Razorpay page: open in a new tab (the existing UX pattern);
      // the pack activates on the payment_link.paid webhook.
      paymentUrl: result.value.paymentUrl,
    });
  }
);

export default app;
