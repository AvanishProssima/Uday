import {
  removeWhatsAppPhoneBinding,
  updateWhatsAppPhoneBindingNumber,
} from "@app/lib/whatsapp/phone_bindings";
import type { WhatsAppPhoneBindingType } from "@app/types/whatsapp";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Mounted at /api/w/:wId/whatsapp/phone_bindings/:bindingId — one Phone
// Binding's admin surface (ticket #460): the number is editable (a typo fix
// keeps the consent + state trail) and the binding is removable. STOP-ed
// bindings refuse number edits server-side (the STOP decision is the
// teammate's). Admin-gated; mutations are audited server-side.

export interface PatchWhatsAppPhoneBindingResponseBody {
  binding: WhatsAppPhoneBindingType;
}

const PatchRequestBodySchema = z.object({
  phoneNumber: z.string().min(1),
});

// Mounted at /api/w/:wId/whatsapp/phone_bindings/:bindingId.
const app = workspaceApp();

/** @ignoreswagger */
app.patch(
  "/",
  ensureIsAdmin(),
  validate("json", PatchRequestBodySchema),
  async (ctx): HandlerResult<PatchWhatsAppPhoneBindingResponseBody> => {
    const auth = ctx.get("auth");
    const bindingId = ctx.req.param("bindingId");
    if (!bindingId) {
      return apiError(ctx, {
        status_code: 400,
        api_error: {
          type: "invalid_request_error",
          message: "Invalid path parameters.",
        },
      });
    }
    const { phoneNumber } = ctx.req.valid("json");

    const result = await updateWhatsAppPhoneBindingNumber(auth, {
      bindingId,
      phoneNumber,
    });
    if (result.isErr()) {
      return apiError(ctx, {
        status_code: result.error.code === "not_admin" ? 403 : 400,
        api_error: {
          type: "invalid_request_error",
          message: result.error.message,
        },
      });
    }
    return ctx.json({ binding: result.value });
  }
);

/** @ignoreswagger */
app.delete(
  "/",
  ensureIsAdmin(),
  async (ctx): HandlerResult<{ success: boolean }> => {
    const auth = ctx.get("auth");
    const bindingId = ctx.req.param("bindingId");
    if (!bindingId) {
      return apiError(ctx, {
        status_code: 400,
        api_error: {
          type: "invalid_request_error",
          message: "Invalid path parameters.",
        },
      });
    }

    const result = await removeWhatsAppPhoneBinding(auth, { bindingId });
    if (result.isErr()) {
      return apiError(ctx, {
        status_code: result.error.code === "not_admin" ? 403 : 400,
        api_error: {
          type: "invalid_request_error",
          message: result.error.message,
        },
      });
    }
    return ctx.json({ success: true });
  }
);

export default app;
