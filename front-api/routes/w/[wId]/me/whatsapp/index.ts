import {
  getWhatsAppBindingForCurrentUser,
  setWhatsAppToggleForCurrentUser,
} from "@app/lib/whatsapp/phone_bindings";
import type { WhatsAppPhoneBindingType } from "@app/types/whatsapp";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsUser } from "@front-api/middlewares/ensure_role";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Mounted at /api/w/:wId/me/whatsapp — the caller's own Phone Binding and
// the per-user WhatsApp toggle in notification preferences (ticket #460,
// user story 8). The toggle is the CONSENT control (CONTEXT.md "Consent":
// revoked by the STOP keyword or the per-user toggle): ON = consent
// granted with the checkbox source (the preferred form), OFF = mute. A
// STOP-ed binding refuses re-enable server-side.

export interface GetMeWhatsAppResponseBody {
  binding: WhatsAppPhoneBindingType | null;
}

export interface PutMeWhatsAppResponseBody {
  binding: WhatsAppPhoneBindingType;
}

const PutRequestBodySchema = z.object({
  enabled: z.boolean(),
});

// Mounted at /api/w/:wId/me/whatsapp.
const app = workspaceApp();

/** @ignoreswagger */
app.get(
  "/",
  ensureIsUser(),
  async (ctx): HandlerResult<GetMeWhatsAppResponseBody> => {
    const auth = ctx.get("auth");

    const binding = await getWhatsAppBindingForCurrentUser(auth);
    return ctx.json({ binding });
  }
);

/** @ignoreswagger */
app.put(
  "/",
  ensureIsUser(),
  validate("json", PutRequestBodySchema),
  async (ctx): HandlerResult<PutMeWhatsAppResponseBody> => {
    const auth = ctx.get("auth");
    const { enabled } = ctx.req.valid("json");

    const result = await setWhatsAppToggleForCurrentUser(auth, { enabled });
    if (result.isErr()) {
      const statusCode = result.error.code === "not_found" ? 404 : 400;
      return apiError(ctx, {
        status_code: statusCode,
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
