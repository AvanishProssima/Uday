import {
  disconnectWhatsAppConnection,
  getWhatsAppConnectionState,
} from "@app/lib/whatsapp/connection_service";
import type { WhatsAppConnectionType } from "@app/types/whatsapp";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";

// Mounted at /api/w/:wId/whatsapp/connection — the WhatsApp Connection's
// admin surface (ticket #459): the connection state (registration done,
// webhook subscription verified, catalog creation per-entry) is visible,
// and the connection is disconnectable. Admin-gated; the disconnect is
// audited server-side. Both verbs are deliberately ungated on the flag and
// the deployment config (visibility and exit stay possible even after the
// Meta config is gone) — gating lives on the connect path only.

export interface GetWhatsAppConnectionResponseBody {
  connection: WhatsAppConnectionType | null;
}

// Mounted at /api/w/:wId/whatsapp/connection.
const app = workspaceApp();

/** @ignoreswagger */
app.get(
  "/",
  ensureIsAdmin(),
  async (ctx): HandlerResult<GetWhatsAppConnectionResponseBody> => {
    const auth = ctx.get("auth");

    const connection = await getWhatsAppConnectionState(auth);
    return ctx.json({ connection });
  }
);

/** @ignoreswagger */
app.delete(
  "/",
  ensureIsAdmin(),
  async (ctx): HandlerResult<{ success: boolean }> => {
    const auth = ctx.get("auth");

    const result = await disconnectWhatsAppConnection(auth);
    if (result.isErr()) {
      // The disconnect cannot be refused for flag/config reasons (it is
      // ungated by design); only a persistence failure can surface here.
      return apiError(ctx, {
        status_code: 500,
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
