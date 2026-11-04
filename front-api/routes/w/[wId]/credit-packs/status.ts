import { CreditResource } from "@app/lib/resources/credit_resource";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureHasWorkspacePermission } from "@front-api/middlewares/ensure_role";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Poll the state of a pack purchase: the pending credit row (keyed to the
// Razorpay payment link) flips to active when the payment_link.paid
// webhook lands. A deleted row (cancelled/expired link) 404s — the client
// treats that as "payment not completed".
const app = workspaceApp();

const GetCreditPackStatusQuerySchema = z.object({
  paymentId: z.string().min(1),
});

/** @ignoreswagger */
app.get(
  "/",
  ensureHasWorkspacePermission(
    "admin",
    "billing",
    "You need billing access to manage prepaid packs."
  ),
  validate("query", GetCreditPackStatusQuerySchema),
  async (ctx) => {
    const auth = ctx.get("auth");
    const { paymentId } = ctx.req.valid("query");

    const credit = await CreditResource.fetchByInvoiceOrLineItemId(
      auth,
      paymentId
    );
    if (!credit) {
      return apiError(ctx, {
        status_code: 404,
        api_error: {
          type: "invalid_request_error",
          message: "No purchase found for this payment.",
        },
      });
    }

    return ctx.json({
      status: credit.startDate ? "active" : "pending",
    });
  }
);

export default app;
