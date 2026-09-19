import {
  createEmbeddedCardSetupCheckoutSession,
  getStripeClient,
  setStripeCustomerDefaultPaymentMethod,
} from "@app/lib/plans/stripe";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureHasWorkspacePermission } from "@front-api/middlewares/ensure_role";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Card capture for prepaid packs (spec #251), Stripe-only:
// - POST /  → embedded setup-mode checkout session (client secret)
// - POST /confirm → bind the created customer to the workspace and promote
//   the captured card to the customer's default payment method.
const app = workspaceApp();

/** @ignoreswagger */
app.post(
  "/",
  ensureHasWorkspacePermission(
    "admin",
    "billing",
    "You need billing access to manage payment methods."
  ),
  async (ctx) => {
    const auth = ctx.get("auth");
    const user = auth.user();
    if (!user) {
      return apiError(ctx, {
        status_code: 401,
        api_error: {
          type: "invalid_request_error",
          message: "No user session.",
        },
      });
    }

    const session = await createEmbeddedCardSetupCheckoutSession({
      owner: auth.getNonNullableWorkspace(),
      user,
    });

    return ctx.json({
      clientSecret: session.clientSecret,
      sessionId: session.sessionId,
    });
  }
);

const PostConfirmSetupBodySchema = z.object({
  sessionId: z.string().min(1),
});

/** @ignoreswagger */
app.post(
  "/confirm",
  ensureHasWorkspacePermission(
    "admin",
    "billing",
    "You need billing access to manage payment methods."
  ),
  validate("json", PostConfirmSetupBodySchema),
  async (ctx) => {
    const auth = ctx.get("auth");
    const workspace = auth.getNonNullableWorkspace();
    const { sessionId } = ctx.req.valid("json");

    const stripe = getStripeClient();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.status !== "complete") {
      return ctx.json({ status: session.status });
    }

    const customerId =
      typeof session.customer === "string"
        ? session.customer
        : session.customer?.id;
    if (!customerId) {
      return apiError(ctx, {
        status_code: 500,
        api_error: {
          type: "internal_server_error",
          message: "Completed setup session has no Stripe customer.",
        },
      });
    }

    await WorkspaceResource.updateStripeCustomerId(workspace.id, customerId);

    const setupIntentId =
      typeof session.setup_intent === "string"
        ? session.setup_intent
        : session.setup_intent?.id;
    if (setupIntentId) {
      const setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
      const paymentMethodId =
        typeof setupIntent.payment_method === "string"
          ? setupIntent.payment_method
          : setupIntent.payment_method?.id;
      if (paymentMethodId) {
        await setStripeCustomerDefaultPaymentMethod({
          stripeCustomerId: customerId,
          paymentMethodId,
          workspaceId: workspace.sId,
        });
      }
    }

    return ctx.json({ status: "complete" });
  }
);

export default app;
