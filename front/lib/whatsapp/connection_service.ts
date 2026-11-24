import { getAgentConfiguration } from "@app/lib/api/assistant/configuration/agent";
import { isRetiredGlobalAgent } from "@app/lib/api/assistant/global_agents/global_agents";
import {
  buildAuditLogTarget,
  emitAuditLogEvent,
} from "@app/lib/api/audit/workos_audit";
import config from "@app/lib/api/config";
import { finalizeUriForProvider } from "@app/lib/api/oauth/utils";
import type { Authenticator } from "@app/lib/auth";
import { hasFeatureFlag } from "@app/lib/auth";
import { frontSequelize } from "@app/lib/resources/storage";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import logger from "@app/logger/logger";
import type { OAuthConnectionType } from "@app/types/oauth/lib";
import { OAuthAPI } from "@app/types/oauth/oauth_api";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import type {
  WhatsAppConnectionType,
  WhatsAppDesignatedAgentType,
} from "@app/types/whatsapp";
import type { Transaction } from "sequelize";
import { WHATSAPP_INTEGRATION_FEATURE_FLAG } from "./client";
import {
  unsubscribeAppFromWaba,
  WhatsAppEmbeddedSignupFlow,
  type WhatsAppSignupStepError,
} from "./embedded_signup";
import { getWhatsAppMonthlyCapState } from "./send_ledger";

/**
 * Composition layer for the WhatsApp Connection lifecycle (ticket #459):
 * the Embedded Signup server-side flow ({@link WhatsAppEmbeddedSignupFlow})
 * plus the two persistence halves — the core OAuth connection (holding the
 * sealed business token, resolvable at send time via `getAccessToken`) and
 * the workspace-facing WhatsApp Connection row (state surfaced to the
 * admin). Thin by design (BACK16): decisions live in the flow module and
 * the resource; this file sequences them and audits the mutations.
 *
 * Gating (decision #430): the CONNECT requires the workspace's
 * `whatsapp_integration` flag AND the deployment config (Meta app id +
 * secret + ES config id — unset means "not configured", the runway-#431
 * state, surfaced honestly rather than as a generic failure). The
 * DISCONNECT and the state read are deliberately ungated: an admin must
 * always be able to see and exit a connection, even after the config is
 * gone or the flag was switched off.
 */

export type WhatsAppConnectionServiceError =
  | { code: "feature_disabled"; message: string }
  | { code: "not_configured"; message: string }
  | { code: "signup_failed"; stepError: WhatsAppSignupStepError }
  | { code: "connection_creation_failed"; message: string };

export interface WhatsAppEmbeddedSignupRuntimeConfig {
  appId: string;
  appSecret: string;
  configId: string;
}

/**
 * The Embedded Signup launcher's runtime availability — one read, two
 * consumers: the launcher route (needs only `enabled` + the public ids) and
 * the connect (maps `reason` to the typed error). The app secret is never
 * exposed to clients (server-side only, SEC1).
 */
export type WhatsAppEmbeddedSignupRuntimeAvailability =
  | { enabled: false; reason: "flag_disabled" | "not_configured" }
  | ({ enabled: true } & WhatsAppEmbeddedSignupRuntimeConfig);

export async function getWhatsAppEmbeddedSignupRuntimeConfig(
  auth: Authenticator
): Promise<WhatsAppEmbeddedSignupRuntimeAvailability> {
  const flagEnabled = await hasFeatureFlag(
    auth,
    WHATSAPP_INTEGRATION_FEATURE_FLAG
  );
  const appId = config.getWhatsAppMetaAppId();
  const appSecret = config.getWhatsAppMetaAppSecret();
  const configId = config.getWhatsAppMetaConfigId();
  if (!flagEnabled) {
    return { enabled: false, reason: "flag_disabled" };
  }
  if (!appId || !appSecret || !configId) {
    return { enabled: false, reason: "not_configured" };
  }
  return { enabled: true, appId, appSecret, configId };
}

async function assertConnectAllowed(
  auth: Authenticator
): Promise<
  Result<WhatsAppEmbeddedSignupRuntimeConfig, WhatsAppConnectionServiceError>
> {
  const runtime = await getWhatsAppEmbeddedSignupRuntimeConfig(auth);
  if (runtime.enabled) {
    return new Ok({
      appId: runtime.appId,
      appSecret: runtime.appSecret,
      configId: runtime.configId,
    });
  }
  if (runtime.reason === "flag_disabled") {
    return new Err({
      code: "feature_disabled",
      message: "The WhatsApp integration is not enabled for this workspace.",
    });
  }
  return new Err({
    code: "not_configured",
    message:
      "WhatsApp connect is not configured on this deployment yet (Meta Tech Provider setup pending).",
  });
}

/**
 * The connect completion: run the Embedded Signup server-side flow, store
 * the finalized OAuth connection (migrated credentials — the token was
 * exchanged on our side), record the workspace's WhatsApp Connection row,
 * and audit the creation.
 */
export async function completeWhatsAppEmbeddedSignup(
  auth: Authenticator,
  {
    code,
    wabaId,
    phoneNumberId,
  }: {
    code: string;
    wabaId: string;
    phoneNumberId: string;
  }
): Promise<
  Result<
    {
      connection: OAuthConnectionType;
      whatsappConnection: WhatsAppConnectionType;
    },
    WhatsAppConnectionServiceError
  >
> {
  const runtimeConfig = await assertConnectAllowed(auth);
  if (runtimeConfig.isErr()) {
    return new Err(runtimeConfig.error);
  }

  const flow = new WhatsAppEmbeddedSignupFlow({
    appId: runtimeConfig.value.appId,
    appSecret: runtimeConfig.value.appSecret,
  });
  const outcome = await flow.completeEmbeddedSignup({
    code,
    wabaId,
    phoneNumberId,
  });
  if (outcome.isErr()) {
    // The step failure's typed diagnostic (code/subcode/Meta message) is in
    // the 400 the admin sees — log it too, so the live-runway debugging does
    // not depend on catching the response.
    logger.error(
      {
        workspaceId: auth.getNonNullableWorkspace().sId,
        step: outcome.error.step,
        message: outcome.error.message,
        graphError: outcome.error.graphError,
      },
      "WhatsApp connect: signup step failed"
    );
    return new Err({ code: "signup_failed", stepError: outcome.error });
  }

  const workspace = auth.getNonNullableWorkspace();
  const oauthApi = new OAuthAPI(config.getOAuthAPIConfig(), logger);
  const cRes = await oauthApi.createConnection({
    provider: "whatsapp",
    metadata: {
      use_case: "platform_actions",
      workspace_id: workspace.sId,
      user_id: auth.getNonNullableUser().sId,
      waba_id: outcome.value.wabaId,
      phone_number_id: outcome.value.phoneNumberId,
    },
    migratedCredentials: {
      redirect_uri: finalizeUriForProvider("whatsapp"),
      access_token: outcome.value.accessToken,
      // Embedded Signup business tokens are long-lived — no expiry, so the
      // core connection never schedules a refresh.
      raw_json: { token_type: "bearer" },
    },
  });
  if (cRes.isErr()) {
    logger.error(
      { workspaceId: workspace.sId, provider: "whatsapp", error: cRes.error },
      "WhatsApp connect: failed to store the OAuth connection"
    );
    return new Err({
      code: "connection_creation_failed",
      message: "Failed to store the WhatsApp connection credentials.",
    });
  }
  const connection = cRes.value.connection;

  // The oauth audit family's authorization moment: every other provider
  // emits `oauth.authorized` from the finalize path; this flow stores the
  // finalized connection directly (migrated credentials), so it emits the
  // same event here — a whatsapp connection's trail stays initiated ->
  // authorized like every other provider's.
  void emitAuditLogEvent({
    auth,
    action: "oauth.authorized",
    targets: [buildAuditLogTarget("workspace", workspace)],
    metadata: {
      provider: "whatsapp",
      connection_id: connection.connection_id,
    },
  });

  const transaction = await frontSequelize.transaction();
  let whatsappConnection: WhatsAppConnectionResource;
  try {
    const wRes = await WhatsAppConnectionResource.makeNew(
      auth,
      {
        wabaId: outcome.value.wabaId,
        phoneNumberId: outcome.value.phoneNumberId,
        displayPhoneNumber: outcome.value.displayPhoneNumber,
        verifiedName: outcome.value.verifiedName,
        oauthConnectionId: connection.connection_id,
        catalogState: outcome.value.catalog,
      },
      { transaction }
    );
    if (wRes.isErr()) {
      throw wRes.error;
    }
    whatsappConnection = wRes.value;
    await transaction.commit();
  } catch (err) {
    await transaction.rollback();
    logger.error(
      { workspaceId: workspace.sId, provider: "whatsapp", err },
      "WhatsApp connect: failed to record the workspace connection"
    );
    return new Err({
      code: "connection_creation_failed",
      message: "Failed to record the WhatsApp connection.",
    });
  }

  void emitAuditLogEvent({
    auth,
    action: "whatsapp_connection.created",
    targets: [buildAuditLogTarget("workspace", workspace)],
    metadata: {
      provider: "whatsapp",
      connection_id: connection.connection_id,
      waba_id: outcome.value.wabaId,
      phone_number_id: outcome.value.phoneNumberId,
      actor_type: "user",
    },
  });

  return new Ok({
    connection,
    whatsappConnection: whatsappConnection.serialize(),
  });
}

/**
 * Disconnect: unsubscribe the app from the WABA's webhooks (best-effort —
 * the Meta side may already be gone) and soft-delete the workspace's
 * connection row. Audited. Idempotent.
 *
 * Deliberately NOT gated on the flag or the deployment config (unlike the
 * connect): an admin must be able to disconnect even after the Meta config
 * is gone or the workspace flag was switched off — an always-possible exit.
 */
export async function disconnectWhatsAppConnection(
  auth: Authenticator
): Promise<
  Result<
    void,
    Extract<
      WhatsAppConnectionServiceError,
      { code: "connection_creation_failed" }
    >
  >
> {
  const live = await WhatsAppConnectionResource.fetchForWorkspace(auth);
  if (!live) {
    return new Ok(undefined);
  }

  // Best-effort unsubscribe: resolve the stored token and tell Meta the
  // app no longer listens. Failures log and proceed — the local disconnect
  // (which stops every send/resolve path) must not depend on Meta.
  const oauthApi = new OAuthAPI(config.getOAuthAPIConfig(), logger);
  const tokenRes = await oauthApi.getAccessToken({
    connectionId: live.oauthConnectionId,
  });
  if (tokenRes.isOk()) {
    await unsubscribeAppFromWaba({
      wabaId: live.wabaId,
      accessToken: tokenRes.value.access_token,
    });
  } else {
    logger.warn(
      {
        workspaceId: auth.getNonNullableWorkspace().sId,
        wabaId: live.wabaId,
      },
      "WhatsApp disconnect: stored token unresolvable; skipping the Meta-side unsubscribe"
    );
  }

  const transaction: Transaction = await frontSequelize.transaction();
  const dRes = await WhatsAppConnectionResource.disconnectForWorkspace(auth, {
    transaction,
  });
  if (dRes.isErr()) {
    await transaction.rollback();
    return new Err({
      code: "connection_creation_failed",
      message: "Failed to disconnect the WhatsApp connection.",
    });
  }
  await transaction.commit();

  void emitAuditLogEvent({
    auth,
    action: "whatsapp_connection.disconnected",
    targets: [buildAuditLogTarget("workspace", auth.getNonNullableWorkspace())],
    metadata: {
      provider: "whatsapp",
      connection_id: live.oauthConnectionId,
      waba_id: live.wabaId,
      phone_number_id: live.phoneNumberId,
      actor_type: "user",
    },
  });

  return new Ok(undefined);
}

/** The admin surface's state read. Null when the workspace is not connected. */
export async function getWhatsAppConnectionState(
  auth: Authenticator
): Promise<WhatsAppConnectionType | null> {
  const row = await WhatsAppConnectionResource.fetchForWorkspace(auth);
  if (!row) {
    return null;
  }
  const serialized = row.serialize();
  // The monthly send cap state (ticket #461, scope (e)): the count rides
  // the state read so the admin card shows "used of limit" next to the
  // Meta billing pointer.
  serialized.monthlyCap = await getWhatsAppMonthlyCapState(
    auth.getNonNullableWorkspace().id
  );
  // The WhatsApp Agent's display name (ticket #462). A designation whose
  // agent no longer resolves reads as "not designated" — which is exactly
  // how resolution treats it.
  serialized.whatsappAgent = await designatedAgentSummary(
    auth,
    row.whatsappAgentConfigurationId
  );
  return serialized;
}

// ─── the WhatsApp Agent (ticket #462) ────────────────────────────────────────

export type WhatsAppAgentDesignationError =
  | { code: "not_admin"; message: string }
  | { code: "no_connection"; message: string }
  | { code: "agent_not_found"; message: string }
  | { code: "agent_not_active"; message: string }
  | { code: "connection_update_failed"; message: string };

/**
 * Admin: designate the workspace's WhatsApp Agent (CONTEXT.md) — the agent
 * that answers every teammate's inbound chat — or clear it with null, which
 * returns the workspace to the default-agent resolution. The agent must be
 * one the workspace can actually invoke (active, not a retired global), so
 * a designation can never point at an agent that would fail every turn.
 * Audited: it routes all inbound chat to one agent.
 */
export async function setWhatsAppAgentDesignation(
  auth: Authenticator,
  {
    agentConfigurationId,
  }: {
    agentConfigurationId: string | null;
  }
): Promise<Result<WhatsAppConnectionType, WhatsAppAgentDesignationError>> {
  if (!auth.isAdmin()) {
    return new Err({
      code: "not_admin",
      message: "Only workspace admins can choose the WhatsApp Agent.",
    });
  }
  const connection = await WhatsAppConnectionResource.fetchForWorkspace(auth);
  if (!connection) {
    return new Err({
      code: "no_connection",
      message: "Connect the workspace's WhatsApp number first.",
    });
  }
  if (agentConfigurationId !== null) {
    const agent = await getAgentConfiguration(auth, {
      agentId: agentConfigurationId,
      variant: "extra_light",
    });
    if (!agent) {
      return new Err({
        code: "agent_not_found",
        message: "No such agent in this workspace.",
      });
    }
    if (agent.status !== "active" || isRetiredGlobalAgent(agent.sId)) {
      return new Err({
        code: "agent_not_active",
        message: "Choose an agent that is active; it must be able to answer.",
      });
    }
  }

  const updated = await connection.setWhatsAppAgent({
    agentConfigurationId,
  });
  if (updated.isErr()) {
    logger.error(
      {
        workspaceId: auth.getNonNullableWorkspace().sId,
        agentConfigurationId,
        err: updated.error,
      },
      "WhatsApp Agent designation failed"
    );
    return new Err({
      code: "connection_update_failed",
      message: "Failed to save the WhatsApp Agent.",
    });
  }

  // AUD4: after the mutation succeeded.
  void emitAuditLogEvent({
    auth,
    action: "whatsapp_connection.agent_designated",
    targets: [buildAuditLogTarget("workspace", auth.getNonNullableWorkspace())],
    metadata: {
      agent_id: agentConfigurationId ?? "none",
    },
  });

  const state = await getWhatsAppConnectionState(auth);
  if (!state) {
    // The row was just updated and read back; this cannot happen without a
    // concurrent disconnect. Surface it rather than return a stale shape.
    return new Err({
      code: "no_connection",
      message: "Connect the workspace's WhatsApp number first.",
    });
  }
  return new Ok(state);
}

async function designatedAgentSummary(
  auth: Authenticator,
  agentConfigurationId: string | null
): Promise<WhatsAppDesignatedAgentType | null> {
  if (agentConfigurationId === null) {
    return null;
  }
  const agent = await getAgentConfiguration(auth, {
    agentId: agentConfigurationId,
    variant: "extra_light",
  });
  return agent ? { agentConfigurationId, agentName: agent.name } : null;
}
