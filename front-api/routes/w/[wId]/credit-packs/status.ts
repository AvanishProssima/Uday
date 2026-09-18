import { CreditResource } from "@app/lib/resources/credit_resource";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureHasWorkspacePermission } from "@front-api/middlewares/ensure_role";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Poll the state of a pack purchase: the pending credit row (keyed to the
// Stripe invoice) flips to active when the `invoice.paid` webhook lands.
const app = workspaceApp();

const GetCreditPackStatusQuerySchema = z.object({
  invoiceId: z.string().min(1),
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
    const { invoiceId } = ctx.req.valid("query");

    const credit = await CreditResource.fetchByInvoiceOrLineItemId(
      auth,
      invoiceId
    );
    if (!credit) {
      return apiError(ctx, {
        status_code: 404,
        api_error: {
          type: "credit_purchase_not_found",
          message: "No purchase found for this invoice.",
        },
      });
    }

    return ctx.json({
      status: credit.startDate ? "active" : "pending",
    });
  }
);

export default app;
