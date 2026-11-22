import config from "@app/lib/api/config";
import type { BaseOAuthStrategyProvider } from "@app/lib/api/oauth/providers/base_oauth_stragegy_provider";
import { getStringFromQuery } from "@app/lib/api/oauth/utils";
import type {
  ExtraConfigType,
  OAuthConnectionType,
  OAuthUseCase,
} from "@app/types/oauth/lib";
import type { ParsedUrlQuery } from "querystring";

/**
 * OAuth provider for the WhatsApp Connection (ticket #459; decision #426).
 *
 * The setup flow IS Meta's Embedded Signup v4 (v2/v3 sunset 2026-10-15) —
 * unlike every other provider this one has NO external authorize redirect.
 * `setupUri` points at an IN-PRODUCT launcher page that runs FB.login with
 * the Tech-Provider config; the callback yields `code` + `waba_id` +
 * `phone_number_id`, and the server-side completion (`POST .../oauth/
 * whatsapp/complete` → `WhatsAppEmbeddedSignupFlow`) exchanges the code for
 * the customer-scoped business token, registers the number, subscribes the
 * app to the WABA's webhooks and ensures the template catalog, storing the
 * finalized connection via migrated credentials (the token is exchanged on
 * OUR side, so the connection is created already-finalized).
 *
 * This is the Slack precedent of a connection provider distinct from a bot
 * provider: the WhatsApp Connection is the workspace-scoped Phase 1 send
 * path; inbound bot ingestion rides the connectors webhook (WA-2).
 *
 * The pending connection created by the standard setup route acts as the
 * flow's state nonce (it carries workspace/user/opener-origin metadata into
 * the launcher URL); the finalized connection is a fresh migrated-
 * credentials creation, so this provider never rides the redirect-finalize
 * path and core's finalize for `whatsapp` is intentionally unsupported.
 */
export class WhatsAppOAuthProvider implements BaseOAuthStrategyProvider {
  setupUri({
    connection,
    useCase,
  }: {
    connection: OAuthConnectionType;
    useCase: OAuthUseCase;
    extraConfig?: ExtraConfigType;
  }): string {
    if (useCase !== "platform_actions") {
      // isExtraConfigValid already refuses non-platform use cases; this
      // guard keeps the URL honest if a caller bypasses it.
      throw new Error(
        `Unsupported use case "${useCase}" for the WhatsApp Connection (workspace-scoped only)`
      );
    }
    const workspaceId = connection.metadata.workspace_id;
    const openerOrigin = connection.metadata.opener_origin;
    const params = new URLSearchParams({
      connection_id: connection.connection_id,
    });
    if (openerOrigin) {
      params.set("opener_origin", openerOrigin);
    }
    return `${config.getAppUrl()}/w/${workspaceId}/oauth/whatsapp/embedded-signup?${params.toString()}`;
  }

  /**
   * The Embedded Signup completion posts the FB.login code to the complete
   * route in a JSON body (SEC1 — no secrets in URLs); these query readers
   * exist for the base contract and are unused by the flow itself.
   */
  codeFromQuery(query: ParsedUrlQuery) {
    return getStringFromQuery(query, "code");
  }

  connectionIdFromQuery(query: ParsedUrlQuery) {
    return getStringFromQuery(query, "connection_id");
  }

  isExtraConfigValid(extraConfig: ExtraConfigType, useCase: OAuthUseCase) {
    // The WhatsApp Connection is workspace-scoped (the platform-connection
    // pattern, not per-user): platform_actions only, and the flow takes no
    // per-connect configuration (the Meta app identity is deployment
    // config, not extraConfig).
    return (
      useCase === "platform_actions" && Object.keys(extraConfig).length === 0
    );
  }
}
