import {
  buildAuditLogTarget,
  emitAuditLogEvent,
  emitAuditLogEventDirect,
} from "@app/lib/api/audit/workos_audit";
import type { Authenticator } from "@app/lib/auth";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { UserResource } from "@app/lib/resources/user_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { renderLightWorkspaceType } from "@app/lib/workspace";
import logger from "@app/logger/logger";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import type {
  WhatsAppConsentSourceType,
  WhatsAppConsentStateType,
  WhatsAppDeliveryErrorType,
  WhatsAppPhoneBindingType,
} from "@app/types/whatsapp";
import { normalizeE164PhoneNumber, toWaIdForm } from "./phone";

export { isStopWhatsAppText } from "./stop";

/**
 * The Phone Binding lifecycle (ticket #460; CONTEXT.md "Phone Binding",
 * "Consent", "Verified Number", "STOP" — use these terms, they are the
 * product's vocabulary).
 *
 * Admin surface: the workspace admin enters teammates' numbers
 * (E.164-normalized through WA-1's phone.ts — stored bare, sent with "+",
 * wa_id compared bare; never fork the normalization). Duplicates (a number
 * already bound in the workspace, a user who already has a binding) and
 * malformed numbers are rejected with guidance the admin can act on.
 *
 * Consent (decision #427): the teammate's own in-product action (the
 * per-user WhatsApp toggle in notification preferences) is the preferred
 * source; an admin attestation is accepted for workspace members. The
 * source is recorded and shown. STOP revokes consent globally.
 *
 * Verified Number: delivery truth rides the status webhook (see
 * ./event_processor.ts) — a send accepted is NOT a send delivered.
 *
 * STOP (CONTEXT.md): an inbound standalone "stop" (any case) immediately
 * revokes consent, syncs the toggle off, and lands the number on the STOP
 * list the send boundary refuses (makeWhatsAppStopListGate).
 *
 * F5 seam (probe finding F5 / spec amendment 4 — STOP via voice note): the
 * STOP application entry point is channel-agnostic on purpose. The
 * mechanical text path ships first (isStopWhatsAppText); WA-6's
 * transcription calls the same seam with source "transcribed_stop" — the
 * consent boundary must honor transcribed intent from inbound audio, not
 * just text.
 */

export type WhatsAppPhoneBindingError =
  | { code: "not_admin"; message: string }
  | { code: "not_found"; message: string }
  | { code: "not_member"; message: string }
  | { code: "invalid_phone_number"; message: string }
  | { code: "duplicate_phone"; message: string }
  | { code: "duplicate_user"; message: string }
  | { code: "stopped_binding"; message: string }
  | { code: "persistence_failed"; message: string };

const INVALID_PHONE_GUIDANCE =
  'Invalid phone number: enter it in E.164 form (8-15 digits, optionally "+"-prefixed, e.g. +919876543210).';

/**
 * PII minimization for the WorkOS audit trail (ticket #460 review gap 8):
 * the audit metadata carries a MASKED phone — first 2 + last 4 digits, the
 * middle bulleted ("91••••••3210"). The raw number stays in the store (the
 * admin surface and the send boundary read it there); the external audit
 * trail keeps attribution (which binding changed, enough to correlate with
 * the binding row) without a third-party copy of the identity key. Applied
 * to every `whatsapp_phone_binding.*` metadata payload.
 */
function maskWhatsAppPhoneForAudit(phone: string): string {
  if (phone.length <= 6) {
    return "•".repeat(phone.length);
  }
  return `${phone.slice(0, 2)}${"•".repeat(phone.length - 6)}${phone.slice(-4)}`;
}

// ─── Admin surface (enter / edit / remove) ───────────────────────────────────

/**
 * Admin: enter a teammate's number. Normalizes through WA-1's phone.ts;
 * rejects duplicates (number already bound, user already bound) and
 * malformed numbers with guidance. `consentSource: "admin_attestation"`
 * grants consent on the spot (the documented fallback, workspace members
 * only); `null` leaves consent pending.
 */
export async function addWhatsAppPhoneBinding(
  auth: Authenticator,
  {
    userId,
    phoneNumber,
    consentSource,
  }: {
    userId: string;
    phoneNumber: string;
    consentSource: WhatsAppConsentSourceType | null;
  }
): Promise<Result<WhatsAppPhoneBindingType, WhatsAppPhoneBindingError>> {
  if (!auth.isAdmin()) {
    return new Err({
      code: "not_admin",
      message: "Only workspace admins can manage WhatsApp phone numbers.",
    });
  }
  if (consentSource !== null && consentSource !== "admin_attestation") {
    return new Err({
      code: "invalid_phone_number",
      message:
        "Admin-entered bindings carry no consent or an admin attestation; the teammate's own checkbox (their WhatsApp toggle) is the other path.",
    });
  }

  const normalized = normalizeE164PhoneNumber(phoneNumber);
  if (normalized.isErr()) {
    return new Err({
      code: "invalid_phone_number",
      message: INVALID_PHONE_GUIDANCE,
    });
  }

  const user = await UserResource.fetchById(userId);
  if (!user) {
    return new Err({
      code: "not_found",
      message: "No such user.",
    });
  }
  const workspace = auth.getNonNullableWorkspace();
  const membership =
    await MembershipResource.getActiveMembershipOfUserInWorkspace({
      user,
      workspace,
    });
  if (!membership) {
    return new Err({
      code: "not_member",
      message:
        "The number's owner must be a member of this workspace (Phone Bindings bind teammates).",
    });
  }

  const stored = normalized.value.stored;
  const existingForPhone = await WhatsAppPhoneBindingResource.fetchByPhone(
    auth,
    stored
  );
  if (existingForPhone) {
    const holders = await UserResource.fetchByModelIds([
      existingForPhone.userId,
    ]);
    const holderEmail = holders[0]?.email ?? "another teammate";
    return new Err({
      code: "duplicate_phone",
      message: `Phone number ${stored} is already bound to ${holderEmail} in this workspace. Edit that binding instead, or remove it first.`,
    });
  }

  const existingForUser =
    await WhatsAppPhoneBindingResource.fetchForUserModelId(auth, user.id);
  if (existingForUser) {
    return new Err({
      code: "duplicate_user",
      message: `${user.email} already has a Phone Binding (${existingForUser.phone}). Edit that binding's number instead, or remove it first.`,
    });
  }

  // The STOP lock (ticket #460): a number whose prior binding sent STOP stays
  // locked even after its binding was removed — the send boundary refuses it,
  // so re-binding it here would silently resurrect messageable consent for a
  // number the teammate opted out with. Live stopped bindings are caught by
  // the duplicate-phone check above; this catches the soft-deleted trail.
  const stoppedForPhone =
    await WhatsAppPhoneBindingResource.fetchStoppedForPhone(
      workspace.id,
      stored
    );
  if (stoppedForPhone) {
    return new Err({
      code: "stopped_binding",
      message:
        "This number sent STOP to this workspace's WhatsApp number, so it cannot be bound again. Consent can only be re-established by the teammate through their own fresh consent.",
    });
  }

  const consentState: WhatsAppConsentStateType =
    consentSource === "admin_attestation" ? "granted" : "pending";

  const created = await WhatsAppPhoneBindingResource.makeNew(auth, {
    userIdModelId: user.id,
    phone: stored,
    consentState,
    consentSource,
    // Consent granted => messageable; pending => muted until the
    // teammate's own toggle (or STOP, which syncs it off).
    whatsappEnabled: consentState === "granted",
  });
  if (created.isErr()) {
    // The unique indexes are the real gate (a concurrent add can race the
    // pre-checks above); surface it as the guidance the admin needs.
    const message = created.error.message;
    if (message.includes("whatsapp_phone_bindings_workspace_phone_live_idx")) {
      return new Err({
        code: "duplicate_phone",
        message: `Phone number ${stored} is already bound in this workspace.`,
      });
    }
    if (message.includes("whatsapp_phone_bindings_workspace_user_live_idx")) {
      return new Err({
        code: "duplicate_user",
        message: `${user.email} already has a Phone Binding.`,
      });
    }
    logger.error(
      { workspaceId: workspace.sId, userId, err: created.error },
      "WhatsApp phone binding creation failed"
    );
    return new Err({
      code: "persistence_failed",
      message: "Failed to save the phone binding.",
    });
  }
  const binding = created.value;
  void emitAuditLogEvent({
    auth,
    action: "whatsapp_phone_binding.created",
    targets: [buildAuditLogTarget("workspace", workspace)],
    metadata: {
      phone: maskWhatsAppPhoneForAudit(stored),
      consent_state: consentState,
      consent_source: consentSource ?? "none",
    },
  });

  return new Ok(serializeBinding(binding, user.sId));
}

/**
 * Admin: change a binding's number (a typo fix keeps the consent + state
 * trail). STOP-ed bindings refuse edits — the STOP decision is the
 * teammate's, not the workspace's.
 */
export async function updateWhatsAppPhoneBindingNumber(
  auth: Authenticator,
  {
    bindingId,
    phoneNumber,
  }: {
    bindingId: string;
    phoneNumber: string;
  }
): Promise<Result<WhatsAppPhoneBindingType, WhatsAppPhoneBindingError>> {
  if (!auth.isAdmin()) {
    return new Err({
      code: "not_admin",
      message: "Only workspace admins can manage WhatsApp phone numbers.",
    });
  }
  const binding = await WhatsAppPhoneBindingResource.fetchForWorkspace(
    auth,
    bindingId
  );
  if (!binding) {
    return new Err({
      code: "not_found",
      message: "No such phone binding.",
    });
  }
  if (binding.stoppedAt) {
    return new Err({
      code: "stopped_binding",
      message:
        "This number sent STOP; consent is revoked and the binding is locked. Remove it or leave it stopped.",
    });
  }

  const normalized = normalizeE164PhoneNumber(phoneNumber);
  if (normalized.isErr()) {
    return new Err({
      code: "invalid_phone_number",
      message: INVALID_PHONE_GUIDANCE,
    });
  }
  const stored = normalized.value.stored;
  if (stored === binding.phone) {
    const holder = await singleUserSId(binding.userId);
    return new Ok(serializeBinding(binding, holder));
  }
  const clashing = await WhatsAppPhoneBindingResource.fetchByPhone(
    auth,
    stored
  );
  if (clashing && clashing.id !== binding.id) {
    const holders = await UserResource.fetchByModelIds([clashing.userId]);
    const holderEmail = holders[0]?.email ?? "another teammate";
    return new Err({
      code: "duplicate_phone",
      message: `Phone number ${stored} is already bound to ${holderEmail} in this workspace.`,
    });
  }
  // The STOP lock: moving a binding ONTO a previously-stopped number would
  // resurrect it (the edit path's own binding is live; the stopped trail may
  // be soft-deleted) — the send boundary refuses it, so the edit refuses it.
  const stoppedForPhone =
    await WhatsAppPhoneBindingResource.fetchStoppedForPhone(
      auth.getNonNullableWorkspace().id,
      stored
    );
  if (stoppedForPhone && stoppedForPhone.id !== binding.id) {
    return new Err({
      code: "stopped_binding",
      message:
        "This number sent STOP to this workspace's WhatsApp number, so it cannot be bound again.",
    });
  }

  try {
    const oldPhone = binding.phone;
    await binding.updatePhone(stored);
    const holder = await singleUserSId(binding.userId);
    void emitAuditLogEvent({
      auth,
      action: "whatsapp_phone_binding.updated_number",
      targets: [
        buildAuditLogTarget("workspace", auth.getNonNullableWorkspace()),
      ],
      metadata: {
        old_phone: maskWhatsAppPhoneForAudit(oldPhone),
        new_phone: maskWhatsAppPhoneForAudit(stored),
      },
    });
    return new Ok(serializeBinding(binding, holder));
  } catch (err) {
    logger.error(
      {
        workspaceId: auth.getNonNullableWorkspace().sId,
        bindingId,
        err,
      },
      "WhatsApp phone binding update failed"
    );
    return new Err({
      code: "persistence_failed",
      message: "Failed to save the phone binding.",
    });
  }
}

/** Admin: remove a binding. Idempotent on absent rows. */
export async function removeWhatsAppPhoneBinding(
  auth: Authenticator,
  { bindingId }: { bindingId: string }
): Promise<Result<void, WhatsAppPhoneBindingError>> {
  if (!auth.isAdmin()) {
    return new Err({
      code: "not_admin",
      message: "Only workspace admins can manage WhatsApp phone numbers.",
    });
  }
  const binding = await WhatsAppPhoneBindingResource.fetchForWorkspace(
    auth,
    bindingId
  );
  if (!binding) {
    return new Ok(undefined);
  }
  const deleted = await binding.delete(auth);
  if (deleted.isErr()) {
    logger.error(
      {
        workspaceId: auth.getNonNullableWorkspace().sId,
        bindingId,
        err: deleted.error,
      },
      "WhatsApp phone binding removal failed"
    );
    return new Err({
      code: "persistence_failed",
      message: "Failed to remove the phone binding.",
    });
  }
  {
    void emitAuditLogEvent({
      auth,
      action: "whatsapp_phone_binding.removed",
      targets: [
        buildAuditLogTarget("workspace", auth.getNonNullableWorkspace()),
      ],
      metadata: {
        phone: maskWhatsAppPhoneForAudit(binding.phone),
        consent_state: binding.consentState,
        stopped: binding.stoppedAt ? "true" : "false",
      },
    });
    return new Ok(undefined);
  }
}

/** Admin listing: the workspace's live bindings, serialized for the UI. */
export async function listWhatsAppPhoneBindings(
  auth: Authenticator
): Promise<WhatsAppPhoneBindingType[]> {
  const bindings = await WhatsAppPhoneBindingResource.listForWorkspace(auth);
  if (bindings.length === 0) {
    return [];
  }
  // One batched user read (GEN14) — the listing shows each binding's owner.
  const users = await UserResource.fetchByModelIds(
    bindings.map((binding) => binding.userId)
  );
  const userSIdByModelId = new Map(users.map((user) => [user.id, user.sId]));

  return bindings.map((binding) =>
    serializeBinding(binding, userSIdByModelId.get(binding.userId) ?? "")
  );
}

// ─── the per-user toggle (notification preferences) ──────────────────────────

/**
 * The per-user WhatsApp toggle (CONTEXT.md "Consent": revoked by the STOP
 * keyword OR the per-user toggle): the teammate's own control in
 * notification preferences. ON = consent granted with the checkbox source
 * (the preferred consent form); OFF = consent revoked (mute). A STOP-ed
 * binding refuses re-enable — STOP is the teammate's explicit global
 * opt-out and only a fresh consent path (out of scope) re-admits.
 */
export async function setWhatsAppToggleForCurrentUser(
  auth: Authenticator,
  { enabled }: { enabled: boolean }
): Promise<
  Result<
    WhatsAppPhoneBindingType,
    Extract<
      WhatsAppPhoneBindingError,
      { code: "not_found" | "stopped_binding" | "persistence_failed" }
    >
  >
> {
  const binding = await WhatsAppPhoneBindingResource.fetchForUser(auth);
  if (!binding) {
    return new Err({
      code: "not_found",
      message:
        "Your workspace admin has not added a WhatsApp number for your account yet.",
    });
  }
  if (binding.stoppedAt && enabled) {
    return new Err({
      code: "stopped_binding",
      message:
        "You sent STOP to this workspace's WhatsApp number, so no messages can be sent to it.",
    });
  }
  // A mute on a STOP-ed binding is a no-op: the binding is already disabled,
  // and running the revoke transition would overwrite the consent SOURCE —
  // `stop_inbound`/`transcribed_stop`, the record of WHY consent is revoked
  // (decision #427: the source is the compliance artifact) — with
  // `user_toggle`. Return the current state unchanged.
  if (binding.stoppedAt && !enabled) {
    return new Ok(serializeBinding(binding, auth.getNonNullableUser().sId));
  }

  const nextConsentState: WhatsAppConsentStateType = enabled
    ? "granted"
    : "revoked";
  const nextConsentSource: WhatsAppConsentSourceType = enabled
    ? "checkbox"
    : "user_toggle";

  try {
    await binding.setConsentState({
      state: nextConsentState,
      source: nextConsentSource,
      whatsappEnabled: enabled,
    });
    void emitAuditLogEvent({
      auth,
      action: enabled
        ? "whatsapp_phone_binding.consent_granted"
        : "whatsapp_phone_binding.consent_revoked",
      targets: [
        buildAuditLogTarget("workspace", auth.getNonNullableWorkspace()),
      ],
      metadata: {
        phone: maskWhatsAppPhoneForAudit(binding.phone),
        consent_source: nextConsentSource,
      },
    });
    return new Ok(serializeBinding(binding, auth.getNonNullableUser().sId));
  } catch (err) {
    logger.error(
      {
        workspaceId: auth.getNonNullableWorkspace().sId,
        userId: auth.getNonNullableUser().sId,
        err,
      },
      "WhatsApp toggle update failed"
    );
    return new Err({
      code: "persistence_failed",
      message: "Failed to save your WhatsApp preference.",
    });
  }
}

/** The caller's own live binding, serialized (the toggle's read). */
export async function getWhatsAppBindingForCurrentUser(
  auth: Authenticator
): Promise<WhatsAppPhoneBindingType | null> {
  const binding = await WhatsAppPhoneBindingResource.fetchForUser(auth);
  if (!binding) {
    return null;
  }
  return serializeBinding(binding, auth.getNonNullableUser().sId);
}

// ─── STOP (inbound, any channel — the F5 seam) ───────────────────────────────

/**
 * The consent boundary's STOP effect — immediate, channel-agnostic (the F5
 * seam): revoke consent, sync the per-user toggle off, put the number on
 * the STOP list the send boundary refuses (makeWhatsAppStopListGate).
 * Idempotent (a repeat STOP is a no-op on an already-stopped binding — the
 * first stoppedAt stays the effective one). The binding is resolved per
 * (workspace, waId — compared bare); an unknown number is ignored + logged
 * (spec: unknown inbound is never replied to).
 */
export async function applyWhatsAppStop({
  workspace,
  waId,
  source,
  waBsuid,
}: {
  workspace: { sId: string; id: number };
  waId: string;
  source: "stop_inbound" | "transcribed_stop";
  /** Meta BSUID observed on the event, when present (probe amendment 5). */
  waBsuid?: string;
}): Promise<boolean> {
  const binding =
    await WhatsAppPhoneBindingResource.fetchByPhoneForWorkspaceModelId(
      workspace.id,
      toWaIdForm(waId)
    );
  if (!binding) {
    logger.info(
      { workspaceId: workspace.sId, waId },
      "WhatsApp STOP for an unbound number — ignored (no reply)"
    );
    return false;
  }
  if (binding.stoppedAt) {
    return true;
  }

  const applied = await binding.recordStop({ source, waBsuid });
  if (applied) {
    // AUDIT2 prefers the real human actor, but the STOP arrives over the
    // webhook (no Authenticator): the system actor records the teammate's
    // own inbound action with its channel in the source.
    const workspaces = await WorkspaceResource.fetchByModelIds([workspace.id]);
    const fullWorkspace = workspaces[0];
    if (fullWorkspace) {
      void emitAuditLogEventDirect({
        workspace: renderLightWorkspaceType({ workspace: fullWorkspace }),
        action: "whatsapp_phone_binding.consent_revoked",
        actor: { type: "system", id: "whatsapp_bot", name: "WhatsApp STOP" },
        targets: [buildAuditLogTarget("workspace", fullWorkspace)],
        context: { location: "internal" },
        metadata: {
          phone: maskWhatsAppPhoneForAudit(binding.phone),
          consent_source: source,
        },
      });
    }
  }
  return true;
}

// ─── the STOP-list gate backing WA-1's send boundary ─────────────────────────

/**
 * The STOP-list lookup backing WA-1's `WhatsAppSendGateContext.isStopListed`
 * (decision #427: STOP revokes globally; sends to STOP-ed numbers are
 * refused at the boundary). Receives the recipient in any surface form —
 * the boundary normalizes to the bare stored form before this closure runs,
 * and this closure compares bare — and answers for the workspace's live
 * bindings (`stoppedAt` set = on the STOP list). One indexed query per
 * send; the monthly send cap (the boundary's other gate) is the send
 * ticket's ledger (WA-5).
 */
export async function makeWhatsAppStopListGate(workspace: {
  id: number;
}): Promise<(phone: string) => Promise<boolean>> {
  return async (phone: string) => {
    const binding =
      await WhatsAppPhoneBindingResource.fetchByPhoneForWorkspaceModelId(
        workspace.id,
        toWaIdForm(phone)
      );
    return binding !== null && binding.stoppedAt !== null;
  };
}

// ─── serialization ───────────────────────────────────────────────────────────

export function serializeBinding(
  binding: WhatsAppPhoneBindingResource,
  userSId: string
): WhatsAppPhoneBindingType {
  const lastDeliveryError: WhatsAppDeliveryErrorType | null =
    binding.lastDeliveryErrorCode !== null ||
    binding.lastDeliveryErrorMessage !== null
      ? {
          code: binding.lastDeliveryErrorCode,
          message: binding.lastDeliveryErrorMessage ?? "",
          at: (binding.lastDeliveryErrorAt ?? binding.updatedAt).toISOString(),
        }
      : null;

  return {
    sId: binding.sId,
    userId: userSId,
    phone: binding.phone,
    consentState: binding.consentState,
    consentSource: binding.consentSource,
    whatsappEnabled: binding.whatsappEnabled,
    verifiedAt: binding.verifiedAt ? binding.verifiedAt.toISOString() : null,
    stoppedAt: binding.stoppedAt ? binding.stoppedAt.toISOString() : null,
    lastDeliveryError,
    waBsuid: binding.waBsuid,
    createdAt: binding.createdAt.toISOString(),
  };
}

async function singleUserSId(userModelId: number): Promise<string> {
  const users = await UserResource.fetchByModelIds([userModelId]);
  return users[0]?.sId ?? "";
}
