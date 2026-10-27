import { processRazorpayWebhookEvent } from "@app/lib/api/razorpay/webhook_handler";
import {
  type RazorpayWebhookEvent,
  razorpayWebhookLogger,
  verifyRazorpayWebhookSignature,
} from "@app/lib/payments/razorpay";
import { createHono } from "@front-api/lib/hono";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";

export type GetResponseBody = {
  success: boolean;
  message?: string;
};

// Mounted at /api/razorpay/webhook (spec #333). Transport only: raw-body
// signature verification and JSON parsing; the business logic lives in
// processRazorpayWebhookEvent (mirrors the Stripe webhook split).
const app = createHono();

/** @ignoreswagger */
app.get(
  "/",
  async (ctx): HandlerResult<GetResponseBody> => ctx.json({ success: true })
);

app.post("/", async (ctx): HandlerResult<GetResponseBody> => {
  const log = razorpayWebhookLogger().child({
    eventId: ctx.req.header("x-razorpay-event-id") ?? null,
  });

  // HMAC-SHA256 over the RAW body — do not parse before verifying.
  const rawBody = Buffer.from(await ctx.req.arrayBuffer());
  const signature = ctx.req.header("x-razorpay-signature") ?? "";
  if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
    log.error(
      { signaturePresent: signature.length > 0 },
      "[Razorpay Webhook] Signature verification failed"
    );
    return apiError(ctx, {
      status_code: 403,
      api_error: {
        type: "internal_server_error",
        message:
          "Invalid Razorpay Webhook event, the signature may not be valid.",
      },
    });
  }

  let event: RazorpayWebhookEvent;
  try {
    event = JSON.parse(rawBody.toString("utf8")) as RazorpayWebhookEvent;
  } catch (error) {
    log.error({ error }, "[Razorpay Webhook] Malformed JSON body");
    return apiError(ctx, {
      status_code: 400,
      api_error: {
        type: "internal_server_error",
        message: "Malformed Razorpay Webhook event.",
      },
    });
  }

  await processRazorpayWebhookEvent(event);
  return ctx.json({ success: true });
});

export default app;
