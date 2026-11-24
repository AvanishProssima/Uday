import config from "@app/lib/api/config";
import type { Authenticator } from "@app/lib/auth";
import { hasFeatureFlag } from "@app/lib/auth";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import type { WhatsAppSendError } from "@app/lib/whatsapp/client";
import { WhatsAppGraphClient } from "@app/lib/whatsapp/client";
import { makeWhatsAppStopListGate } from "@app/lib/whatsapp/phone_bindings";
import {
  makeWhatsAppMonthlyCapGate,
  WHATSAPP_INTEGRATION_FLAG,
  type WhatsAppMonthlyCapGateOptions,
} from "@app/lib/whatsapp/send_ledger";
import {
  sanitizeWhatsAppTemplateParam,
  type WhatsAppCatalogLanguage,
  type WhatsAppCatalogTemplateName,
} from "@app/lib/whatsapp/templates";
import logger from "@app/logger/logger";
import { OAuthAPI } from "@app/types/oauth/oauth_api";
import { Err, Ok, type Result } from "@app/types/shared/result";
import type { WhatsAppSendKindType } from "@app/types/whatsapp";

/**
 * The WhatsApp send service (ticket #461) — the composition layer every
 * Phase-1 sender rides: the agent tool's document requests, the
 * task-assignment pings, the due-date sweep, the digest and the release of
 * queued reminders. It resolves the workspace's WhatsApp Connection (flag +
 * connection + sealed token), constructs WA-1's client with the REAL gates
 * (STOP list + monthly cap ledger — no side-door client exists), and
 * applies the delivery targeting rule.
 *
 * Delivery targeting (CONTEXT.md "Verified Number" + "Consent"): a send
 * goes only to a current workspace member whose consented, unmuted,
 * non-STOP-ed binding Meta can reach. The FIRST outbound to a consented,
 * never-contacted number IS the verification send — a binding becomes a Verified Number on its first
 * DELIVERED outbound (delivery truth rides the status webhook), so requiring
 * verifiedAt BEFORE any send would dead-lock verification (nothing else in
 * the product sends). The one hard failure gate is a recorded 131026
 * (recipient not on WhatsApp): that binding is flagged in-product and
 * skipped until the admin fixes the number. And the recipient must still
 * be a member: a removed teammate's binding and task assignments outlive
 * the revoke, but consent by attestation stands on the membership
 * (decision #427) and they can no longer open the tasks a message would be
 * about. Every skip carries a reason — callers surface them, never silent.
 *
 * Phase-1 language is `en` (the catalog carries `hi`; per-user language
 * preference is a follow-up recorded on ticket #461).
 */

export const WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT: WhatsAppCatalogLanguage = "en";

export type WhatsAppSkipReason =
  | "no_binding"
  | "consent_pending"
  | "consent_revoked"
  | "muted_by_user"
  | "stop_listed"
  | "delivery_previously_failed"
  | "duplicate_send"
  | "cap_exhausted"
  | "feature_disabled"
  | "no_connection"
  | "no_token"
  | "no_membership"
  | "workspace_missing"
  | "corrupt_payload"
  /** A release-path skip: the row re-queued past quiet hours. */
  | "quiet_hours"
  /**
   * Release-time re-check of a due-date reminder's task: it is no longer
   * the assignee's to send.
   */
  | "task_deleted"
  | "task_done"
  | "task_reassigned"
  | "task_rescheduled";

export type WhatsAppSendOutcome =
  | { outcome: "sent"; wamid: string; verified: boolean }
  | { outcome: "skipped"; reason: WhatsAppSkipReason; detail?: string }
  | { outcome: "failed"; error: string; retryable: boolean };

/** Meta's not-on-WhatsApp error — the one failure class that blocks sends. */
const NOT_ON_WHATSAPP_ERROR_CODE = 131_026;

export interface ResolvedWhatsAppSendContext {
  connection: WhatsAppConnectionResource;
  client: WhatsAppGraphClient;
  binding: WhatsAppPhoneBindingResource | null;
}

/**
 * The workspace's send context: flag + live connection + token + the REAL
 * gates. `capOptions` binds the per-send ledger context (kind, binding,
 * dedupeKey) into the cap gate so the boundary's accepted-send record is a
 * complete ledger row.
 */
export async function resolveWhatsAppSendContext(
  auth: Authenticator,
  {
    userIdModelId,
    capOptions,
  }: {
    userIdModelId?: number;
    capOptions: WhatsAppMonthlyCapGateOptions;
  }
): Promise<
  Result<
    ResolvedWhatsAppSendContext,
    { skipReason: WhatsAppSkipReason; detail?: string }
  >
> {
  const workspace = auth.getNonNullableWorkspace();
  const featureEnabled = await hasFeatureFlag(auth, WHATSAPP_INTEGRATION_FLAG);
  if (!featureEnabled) {
    return new Err({ skipReason: "feature_disabled" });
  }

  const connection = await WhatsAppConnectionResource.fetchForWorkspace(auth);
  if (!connection) {
    return new Err({ skipReason: "no_connection" });
  }

  const binding = userIdModelId
    ? await WhatsAppPhoneBindingResource.fetchForUserModelId(
        auth,
        userIdModelId
      )
    : null;
  if (userIdModelId && !binding) {
    return new Err({ skipReason: "no_binding" });
  }

  const oauthApi = new OAuthAPI(config.getOAuthAPIConfig(), logger);
  const tokenRes = await oauthApi.getAccessToken({
    connectionId: connection.oauthConnectionId,
  });
  if (tokenRes.isErr()) {
    return new Err({ skipReason: "no_token" });
  }

  const monthlyCap = await makeWhatsAppMonthlyCapGate(workspace.id, {
    ...capOptions,
    bindingIdModelId: binding?.id ?? capOptions.bindingIdModelId ?? null,
  });
  const client = new WhatsAppGraphClient(
    {
      wabaId: connection.wabaId,
      phoneNumberId: connection.phoneNumberId,
      accessToken: tokenRes.value.access_token,
    },
    {
      featureEnabled: true, // checked just above; the boundary only reads it
      isStopListed: await makeWhatsAppStopListGate(workspace),
      monthlyCap,
    }
  );

  return new Ok({
    connection,
    client,
    binding: binding ?? null,
  });
}

/**
 * The recipient's Phone Binding as the targeting rule sees it: null when
 * nothing about the binding blocks a send, else the skip reason. Pure, so
 * the single-send path and the sweep's batch path share one rule.
 * Membership is a separate read (see `resolveSendableBindingForUser`).
 */
export function whatsappBindingSkipReason(
  binding: WhatsAppPhoneBindingResource | null
): WhatsAppSkipReason | null {
  if (binding === null) {
    return "no_binding";
  }
  if (binding.stoppedAt) {
    return "stop_listed";
  }
  if (binding.consentState === "pending") {
    return "consent_pending";
  }
  if (binding.consentState === "revoked") {
    return "consent_revoked";
  }
  if (!binding.whatsappEnabled) {
    return "muted_by_user";
  }
  if (binding.lastDeliveryErrorCode === NOT_ON_WHATSAPP_ERROR_CODE) {
    return "delivery_previously_failed";
  }
  return null;
}

/**
 * The delivery targeting rule (module doc): returns the binding, or the
 * skip reason. Workspace-model-id addressed so the release paths (temporal
 * activities with no member Authenticator) ride the same rule.
 */
export async function resolveSendableBindingForUser(
  workspaceModelId: number,
  userIdModelId: number
): Promise<
  Result<
    WhatsAppPhoneBindingResource,
    { skipReason: WhatsAppSkipReason; detail?: string }
  >
> {
  const binding =
    await WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
      workspaceModelId,
      userIdModelId
    );
  if (binding === null) {
    return new Err({ skipReason: "no_binding" });
  }
  const bindingSkipReason = whatsappBindingSkipReason(binding);
  if (bindingSkipReason !== null) {
    return new Err(
      bindingSkipReason === "delivery_previously_failed"
        ? {
            skipReason: bindingSkipReason,
            detail:
              "the number was flagged not-on-WhatsApp (131026); an admin must fix the number",
          }
        : { skipReason: bindingSkipReason }
    );
  }
  const isMember = await MembershipResource.hasActiveMembershipForUserModelId({
    workspaceModelId,
    userModelId: userIdModelId,
  });
  if (!isMember) {
    return new Err({ skipReason: "no_membership" });
  }
  return new Ok(binding);
}

/**
 * Send one catalog template to a user NOW (the immediate path: assignment
 * pings, document requests, released queue rows). Every gate runs — flag,
 * STOP, cap, targeting — and the outcome is typed: sent / skipped(reason) /
 * failed(retryable).
 */
export async function sendWhatsAppTemplateToUserNow({
  auth,
  userIdModelId,
  kind,
  templateName,
  language = WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT,
  bodyParams,
  dedupeKey = null,
}: {
  auth: Authenticator;
  userIdModelId: number;
  /** Where the send came from — the send ledger's `kind`. */
  kind: WhatsAppSendKindType;
  templateName: WhatsAppCatalogTemplateName;
  language?: WhatsAppCatalogLanguage;
  bodyParams: string[];
  dedupeKey?: string | null;
}): Promise<WhatsAppSendOutcome> {
  const workspace = auth.getNonNullableWorkspace();

  // The workspace flag gates everything (decision #430, default OFF) —
  // checked first so a disabled workspace sees the honest refusal, not a
  // targeting skip.
  const featureEnabled = await hasFeatureFlag(auth, WHATSAPP_INTEGRATION_FLAG);
  if (!featureEnabled) {
    return { outcome: "skipped", reason: "feature_disabled" };
  }

  if (dedupeKey) {
    const existing = await WhatsAppSendLedgerResource.fetchForDedupeKey({
      workspaceModelId: workspace.id,
      dedupeKey,
    });
    if (existing) {
      return { outcome: "skipped", reason: "duplicate_send" };
    }
  }

  const targeting = await resolveSendableBindingForUser(
    workspace.id,
    userIdModelId
  );
  if (targeting.isErr()) {
    return {
      outcome: "skipped",
      reason: targeting.error.skipReason,
      detail: targeting.error.detail,
    };
  }
  const binding = targeting.value;

  const context = await resolveWhatsAppSendContext(auth, {
    userIdModelId,
    capOptions: {
      kind,
      bindingIdModelId: binding.id,
      dedupeKey,
    },
  });
  if (context.isErr()) {
    return {
      outcome: "skipped",
      reason: context.error.skipReason,
      detail: context.error.detail,
    };
  }

  // Meta rejects a parameter that carries a newline, a tab or a long
  // whitespace run (error 132000): task text and agent text are unbounded
  // user content, so every parameter is flattened at this one boundary.
  const sendResult = await context.value.client.sendTemplateMessage({
    to: binding.phone,
    templateName,
    language,
    bodyParams: bodyParams.map(sanitizeWhatsAppTemplateParam),
  });

  if (sendResult.isOk()) {
    return {
      outcome: "sent",
      wamid: sendResult.value.wamid,
      verified: binding.verifiedAt !== null,
    };
  }

  return sendErrorToOutcome(sendResult.error);
}

/** Map the boundary's typed errors onto the service outcome surface. */
export function sendErrorToOutcome(
  error: WhatsAppSendError
): WhatsAppSendOutcome {
  switch (error.kind) {
    case "feature_disabled":
      return { outcome: "skipped", reason: "feature_disabled" };
    case "stop_listed":
      return { outcome: "skipped", reason: "stop_listed" };
    case "monthly_cap_exhausted":
      return {
        outcome: "skipped",
        reason: "cap_exhausted",
        detail: `monthly cap of ${error.limit} reached`,
      };
    case "invalid_phone_number":
      // Bindings store normalized numbers; this is a corrupt-binding class.
      return {
        outcome: "failed",
        error: "invalid phone number on binding",
        retryable: false,
      };
    case "template_param_mismatch":
      // A programming bug (the catalog pre-flight owns param counts).
      return {
        outcome: "failed",
        error: `template ${error.templateName} param mismatch (${error.got} for ${error.expected})`,
        retryable: false,
      };
    case "invalid_interactive_message":
      // A programming bug (the client pre-flights the quick-reply shape).
      return {
        outcome: "failed",
        error: `invalid interactive message (${error.reason})`,
        retryable: false,
      };
    case "graph_api_error": {
      const retryable =
        error.graphError.kind === "rate_limited" ||
        error.graphError.kind === "network_error";
      return {
        outcome: "failed",
        error: `graph ${error.graphError.kind} (code ${error.graphError.code ?? "?"}, subcode ${error.graphError.subcode ?? "?"})`,
        retryable,
      };
    }
    default: {
      const exhaustive: never = error;
      void exhaustive;
      return {
        outcome: "failed",
        error: "unknown send error",
        retryable: false,
      };
    }
  }
}

/**
 * Format the digest's single body parameter: "1) task — due when; 2) ..."
 * bounded to 8 entries with an honest overflow line (the 1,024-char
 * template body cap makes the bound mandatory, not cosmetic).
 */
export function formatWhatsAppDigestParam(
  entries: readonly { title: string; dueLabel: string }[],
  {
    maxEntries = 8,
    overflowLabel = "no other tasks are due soon",
    maxTitleLength = 80,
    maxLength = 700,
  }: {
    maxEntries?: number;
    overflowLabel?: string;
    maxTitleLength?: number;
    maxLength?: number;
  } = {}
): string {
  const included = entries.slice(0, maxEntries);
  const lines = included.map((entry, index) => {
    // Task titles are user content of unbounded length; the WhatsApp
    // template body (static text + parameters) is capped at 1,024 chars,
    // so the digest parameter is char-bounded well under that.
    const title =
      entry.title.length > maxTitleLength
        ? `${entry.title.slice(0, maxTitleLength - 1)}…`
        : entry.title;
    return `${index + 1}) ${title} — due ${entry.dueLabel}`;
  });
  const overflow = entries.length - included.length;
  if (overflow > 0) {
    lines.push(`+${overflow} more due soon — see the app for the full list`);
  }
  if (lines.length === 0) {
    lines.push(overflowLabel);
  }
  const param = lines.join("; ");
  if (param.length <= maxLength) {
    return param;
  }
  // Drop entries tail-first until the bound holds, then say so honestly.
  const kept = [...lines];
  while (kept.length > 1 && kept.join("; ").length > maxLength) {
    kept.pop();
  }
  const dropped = lines.length - kept.length;
  const bounded = kept.join("; ");
  return `${bounded.slice(0, maxLength)}${bounded.length > maxLength ? "…" : ""}${dropped > 0 ? ` (+${dropped} more truncated — see the app)` : ""}`;
}
