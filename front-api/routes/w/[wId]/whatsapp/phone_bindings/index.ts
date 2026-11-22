import {
  addWhatsAppPhoneBinding,
  listWhatsAppPhoneBindings,
} from "@app/lib/whatsapp/phone_bindings";
import type { WhatsAppPhoneBindingType } from "@app/types/whatsapp";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Mounted at /api/w/:wId/whatsapp/phone_bindings — the Phone Bindings'
// admin surface (ticket #460): the workspace's teammates' numbers
// (E.164-normalized), consent state + source, Verified Number state,
// failed-delivery flags, and the STOP list. Admin-gated (decision #427:
// the workspace admin enters the numbers); mutations are audited
// server-side.

export interface GetWhatsAppPhoneBindingsResponseBody {
  bindings: WhatsAppPhoneBindingType[];
}

export interface PostWhatsAppPhoneBindingResponseBody {
  binding: WhatsAppPhoneBindingType;
}

const PostRequestBodySchema = z.object({
  userId: z.string().min(1),
  phoneNumber: z.string().min(1),
  consentSource: z.enum(["admin_attestation"]).nullable(),
});

// Mounted at /api/w/:wId/whatsapp/phone_bindings.
const app = workspaceApp();

/** @ignoreswagger */
app.get(
  "/",
  ensureIsAdmin(),
  async (ctx): HandlerResult<GetWhatsAppPhoneBindingsResponseBody> => {
    const auth = ctx.get("auth");

    const bindings = await listWhatsAppPhoneBindings(auth);
    return ctx.json({ bindings });
  }
);

/** @ignoreswagger */
app.post(
  "/",
  ensureIsAdmin(),
  validate("json", PostRequestBodySchema),
  async (ctx): HandlerResult<PostWhatsAppPhoneBindingResponseBody> => {
    const auth = ctx.get("auth");
    const { userId, phoneNumber, consentSource } = ctx.req.valid("json");

    const result = await addWhatsAppPhoneBinding(auth, {
      userId,
      phoneNumber,
      consentSource,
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

export default app;
