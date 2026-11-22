import type { WhatsAppConnectionServiceError } from "@app/lib/whatsapp/connection_service";
import { completeWhatsAppEmbeddedSignup } from "@app/lib/whatsapp/connection_service";
import { formatWhatsAppSignupStepError } from "@app/lib/whatsapp/embedded_signup";
import type { OAuthConnectionType } from "@app/types/oauth/lib";
import { assertNever } from "@app/types/shared/utils/assert_never";
import type { WhatsAppConnectionType } from "@app/types/whatsapp";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Mounted at /api/w/:wId/oauth/whatsapp/complete — the Embedded Signup v4
// completion (ticket #459). The launcher page posts the FB.login callback
// values here; the server-side flow (code exchange → number registration →
// webhook subscription + verification → catalog) runs, and BOTH connection
// records (core OAuth + workspace WhatsApp Connection) are created on
// success. Admin-gated: connecting the workspace's number is an admin
// operation (decision #426).

export type PostWhatsAppCompleteResponseBody = {
  connection: OAuthConnectionType;
  whatsappConnection: WhatsAppConnectionType;
};

const PostBodySchema = z.object({
  // The FB.login callback values (ES v4). Ids are Meta numeric ids.
  code: z.string().min(1),
  wabaId: z.string().regex(/^\d+$/),
  phoneNumberId: z.string().regex(/^\d+$/),
});

function signupErrorToApiError(error: WhatsAppConnectionServiceError): {
  status_code: 400 | 403 | 503 | 500;
  message: string;
} {
  switch (error.code) {
    case "feature_disabled":
      return { status_code: 403, message: error.message };
    case "not_configured":
      return { status_code: 503, message: error.message };
    case "signup_failed":
      return {
        status_code: 400,
        message: `WhatsApp connect failed at ${error.stepError.step}: ${formatWhatsAppSignupStepError(error.stepError)}`,
      };
    case "connection_creation_failed":
      return { status_code: 500, message: error.message };
    default:
      assertNever(error);
  }
}

// Mounted at /api/w/:wId/oauth/whatsapp/complete.
const app = workspaceApp();

/** @ignoreswagger */
app.post(
  "/",
  ensureIsAdmin(),
  validate("json", PostBodySchema),
  async (ctx): HandlerResult<PostWhatsAppCompleteResponseBody> => {
    const auth = ctx.get("auth");
    const { code, wabaId, phoneNumberId } = ctx.req.valid("json");

    const result = await completeWhatsAppEmbeddedSignup(auth, {
      code,
      wabaId,
      phoneNumberId,
    });
    if (result.isErr()) {
      const { status_code, message } = signupErrorToApiError(result.error);
      return apiError(ctx, {
        status_code,
        api_error: { type: "invalid_request_error", message },
      });
    }

    return ctx.json({
      connection: result.value.connection,
      whatsappConnection: result.value.whatsappConnection,
    });
  }
);

export default app;
