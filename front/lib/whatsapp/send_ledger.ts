import config from "@app/lib/api/config";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import type {
  WhatsAppAcceptedSendInfo,
  WhatsAppMonthlyCapGate,
} from "@app/lib/whatsapp/client";
import { WHATSAPP_INTEGRATION_FEATURE_FLAG } from "@app/lib/whatsapp/client";
import logger from "@app/logger/logger";

/** The workspace flag gating every send, re-exported for the send service. */
export const WHATSAPP_INTEGRATION_FLAG = WHATSAPP_INTEGRATION_FEATURE_FLAG;

/**
 * The monthly send cap backed by the REAL send ledger (ticket #461, scope
 * (e) — decision #430's "runaway sweep safety valve", now with real
 * traffic). WA-1's boundary called the gate caller-supplied; this module is
 * that caller.
 *
 * - The cap window is the current IST calendar month
 *   (whatsapp_time.istMonthStart) — the workspace's own timezone, not the
 *   platform's.
 * - `recordAcceptedSend` is invoked BY the boundary once per ACCEPTED send
 *   (the tightened WA-1 interface hands over wamid/to/template), so no send
 *   can bypass the ledger — the row is minted at the boundary, never by a
 *   side-door path.
 * - The per-send context (kind, binding, dedupeKey) is bound into the gate
 *   object by the send service when it constructs the client, so the ledger
 *   row is complete without widening the boundary's call signature further.
 *
 * Check-then-send-then-record is not atomic across concurrent sends (WA-1's
 * doc); the overshoot is bounded by in-flight sends — unchanged semantics.
 */

export const WHATSAPP_MONTHLY_SEND_CAP_DEFAULT = 1000;

/**
 * The in-product billing pointer (decision #430: "an in-product pointer —
 * billing lives in your WhatsApp/Meta account"). Surfaced on the admin
 * connection card and in the tool's cap-exhausted refusal text.
 */
export const WHATSAPP_BILLING_POINTER_TEXT =
  "WhatsApp messaging costs are billed by Meta directly on your workspace's own WhatsApp account — usage and invoices live in Meta Business Suite > WhatsApp Manager > Billing.";

export function getWhatsAppMonthlySendCapLimit(): number {
  return (
    config.getWhatsAppMonthlySendCap() ?? WHATSAPP_MONTHLY_SEND_CAP_DEFAULT
  );
}

export interface WhatsAppMonthlyCapGateOptions {
  /** Override for tests / future per-workspace caps. */
  limit?: number;
  /** The send-ledger `kind` bound into every row this gate records. */
  kind?: string;
  /** The recipient's Phone Binding model id, when the send is binding-targeted. */
  bindingIdModelId?: number | null;
  /** Fire-once dedupe key (sweep/digest/assignment sends); null for explicit sends. */
  dedupeKey?: string | null;
}

export async function makeWhatsAppMonthlyCapGate(
  workspaceModelId: number,
  options: WhatsAppMonthlyCapGateOptions = {}
): Promise<WhatsAppMonthlyCapGate> {
  const limit = options.limit ?? getWhatsAppMonthlySendCapLimit();
  const kind = options.kind ?? "unknown";
  const bindingIdModelId = options.bindingIdModelId ?? null;
  const dedupeKey = options.dedupeKey ?? null;
  return {
    limit,
    currentCount: async () =>
      WhatsAppSendLedgerResource.countForWorkspaceSinceIstMonthStart({
        workspaceModelId,
      }),
    recordAcceptedSend: async (info: WhatsAppAcceptedSendInfo) => {
      // Workspace-model-id addressed like the STOP gate (no Authenticator on
      // the gate path); the row is complete: wamid + template identity from
      // the boundary, kind/binding/dedupe bound at gate construction.
      const recorded =
        await WhatsAppSendLedgerResource.recordAcceptedSendForWorkspaceModelId({
          workspaceModelId,
          wamid: info.wamid,
          kind,
          templateName: info.templateName,
          language: info.language,
          bindingIdModelId,
          recipientPhone: info.phoneStored,
          dedupeKey,
        });
      if (recorded.isErr()) {
        // A dedupe-key unique violation here means the SAME automated send
        // was accepted twice (an in-flight race across two client runs) —
        // log it, never throw past the boundary (the send DID go out).
        logger.warn(
          {
            workspaceModelId,
            wamid: info.wamid,
            dedupeKey,
            err: recorded.error.message,
          },
          "WhatsApp send-ledger record failed after an accepted send"
        );
      }
    },
  };
}

/** The admin surface's cap read (the connection card's "this month" line). */
export async function getWhatsAppMonthlyCapState(
  workspaceModelId: number
): Promise<{ limit: number; usedThisMonth: number }> {
  const usedThisMonth =
    await WhatsAppSendLedgerResource.countForWorkspaceSinceIstMonthStart({
      workspaceModelId,
    });
  return { limit: getWhatsAppMonthlySendCapLimit(), usedThisMonth };
}
