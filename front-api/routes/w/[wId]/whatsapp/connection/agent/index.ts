import { setWhatsAppAgentDesignation } from "@app/lib/whatsapp/connection_service";
import type { WhatsAppConnectionType } from "@app/types/whatsapp";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Mounted at /api/w/:wId/whatsapp/connection/agent — the WhatsApp Agent's
// admin control (ticket #462): an admin designates the one agent that
// answers the workspace's inbound WhatsApp chats, or clears the designation
// (null) to return to default-agent resolution. Admin-gated; audited
// server-side.

export interface PostWhatsAppConnectionAgentResponseBody {
  connection: WhatsAppConnectionType;
}

const PostRequestBodySchema = z.object({
  /** The agent's sId, or null to clear the designation. */
  agentConfigurationId: z.string().min(1).nullable(),
});

// Mounted at /api/w/:wId/whatsapp/connection/agent.
const app = workspaceApp();

/** @ignoreswagger */
app.post(
  "/",
  ensureIsAdmin(),
  validate("json", PostRequestBodySchema),
  async (ctx): HandlerResult<PostWhatsAppConnectionAgentResponseBody> => {
    const auth = ctx.get("auth");
    const { agentConfigurationId } = ctx.req.valid("json");

    const result = await setWhatsAppAgentDesignation(auth, {
      agentConfigurationId,
    });
    if (result.isErr()) {
      // 403 only for the role refusal (the middleware already gates admins;
      // this keeps the handler honest if it is ever reused ungated); every
      // other refusal is a request the admin can act on.
      return apiError(ctx, {
        status_code: result.error.code === "not_admin" ? 403 : 400,
        api_error: {
          type: "invalid_request_error",
          message: result.error.message,
        },
      });
    }
    return ctx.json({ connection: result.value });
  }
);

export default app;
