import { getWhatsAppEmbeddedSignupRuntimeConfig } from "@app/lib/whatsapp/connection_service";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import type { HandlerResult } from "@front-api/middlewares/utils";

// Mounted at /api/w/:wId/oauth/whatsapp/embedded_signup_config — what the
// in-product Embedded Signup launcher page needs to run FB.login (ticket
// #459). Admin-gated like the other WhatsApp Connection routes: the launcher
// is opened only by the admin connect flow (the popup rides the admin's
// session). `enabled` is the single honesty gate: the workspace flag AND the
// deployment's Meta app identity (runway #431). The app secret is NEVER
// returned (SEC1) — it stays server-side for the code exchange.

export interface GetWhatsAppEmbeddedSignupConfigResponseBody {
  enabled: boolean;
  /** The Meta app id — public (client identity for FB.init). */
  appId: string | null;
  /** The Tech-Provider Embedded Signup config id (public). */
  configId: string | null;
}

// Mounted at /api/w/:wId/oauth/whatsapp/embedded_signup_config.
const app = workspaceApp();

/** @ignoreswagger */
app.get(
  "/",
  ensureIsAdmin(),
  async (ctx): HandlerResult<GetWhatsAppEmbeddedSignupConfigResponseBody> => {
    const auth = ctx.get("auth");

    const runtime = await getWhatsAppEmbeddedSignupRuntimeConfig(auth);
    if (!runtime.enabled) {
      return ctx.json({ enabled: false, appId: null, configId: null });
    }
    return ctx.json({
      enabled: true,
      appId: runtime.appId,
      configId: runtime.configId,
    });
  }
);

export default app;
