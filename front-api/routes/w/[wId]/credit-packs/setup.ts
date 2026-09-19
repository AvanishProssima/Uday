import { confirmCardSetupForWorkspace } from "@app/lib/credits/packs";
import { createEmbeddedCardSetupCheckoutSession } from "@app/lib/plans/stripe";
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
    const user = auth.getNonNullableUser().toJSON();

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
    const { sessionId } = ctx.req.valid("json");

    const result = await confirmCardSetupForWorkspace({ auth, sessionId });
    if (result.isErr()) {
      const err = result.error;
      if (err instanceof Error) {
        return apiError(ctx, {
          status_code: 500,
          api_error: {
            type: "internal_server_error",
            message: "Failed to confirm payment method.",
          },
        });
      }
      switch (err.code) {
        case "incomplete":
          return ctx.json({ status: "incomplete" });
        case "no_customer":
          return apiError(ctx, {
            status_code: 500,
            api_error: {
              type: "internal_server_error",
              message: "Completed setup session has no Stripe customer.",
            },
          });
        case "stripe_error":
          return apiError(ctx, {
            status_code: 502,
            api_error: {
              type: "service_unavailable",
              message: err.message,
            },
          });
      }
    }

    return ctx.json({ status: result.value.status });
  }
);

export default app;
