import { createHash } from "node:crypto";
import type { Authenticator } from "@app/lib/auth";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import {
  resolveSendableBindingForUser,
  sendWhatsAppTemplateToUserNow,
  WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT,
  type WhatsAppSendOutcome,
} from "@app/lib/whatsapp/send_service";
import { whatsappTargetingGuidance } from "@app/lib/whatsapp/tool_text";
import {
  formatDateForTemplate,
  formatDueDateForTemplate,
  parseWhatsAppToolInstant,
  shiftForWhatsAppQuietHours,
} from "@app/lib/whatsapp/whatsapp_time";
import logger from "@app/logger/logger";
import { launchWhatsAppScheduledReminderWorkflow } from "@app/temporal/whatsapp/client";
import { Err, Ok, type Result } from "@app/types/shared/result";

/**
 * The agent-facing WhatsApp tool logic (ticket #461, scope (a)): the two
 * capabilities decision #428 names — explicit one-off Reminders
 * ("remind Ravi at 5 PM to send the GST certificate") and
 * document-collection requests — executed on the workspace's WhatsApp
 * Connection through the send service (every path passes the WA-1
 * boundary: flag, STOP, cap, targeting).
 *
 * - send_reminder schedules a queued notification (the Reminder record,
 *   CONTEXT.md) with the quiet-shifted releaseAt and launches the
 *   exact-timing temporal workflow. Delivered via the `task_reminder`
 *   template ({{1}} = requester, {{2}} = the message) — templates are the
 *   only business-initiated channel (F1: free-form outside the 24h window
 *   fails asynchronously).
 * - send_document_request sends the `document_request` template NOW
 *   ({{1}} = document, {{2}} = context, {{3}} = deadline).
 *
 * A time the agent gives with no zone is read in Asia/Kolkata, the
 * workspace timezone (decision #430) — never as UTC. A date alone ("2030-
 * 01-15") means that calendar day: a reminder goes out at 08:00 that
 * morning (after the quiet-hours hold), a deadline renders as the date.
 *
 * Scheduling targets are validated at SCHEDULE time (a muted/STOP-ed/
 * unbound/removed teammate refuses the tool call immediately — the agent
 * can tell the user now instead of discovering a skipped send later) and
 * re-checked at RELEASE time (consent can change between schedule and
 * delivery).
 */

// The agent-facing refusal text lives in the pure text module.
export { whatsappTargetingGuidance };

export type WhatsAppToolRefusal = {
  code: "invalid_input" | "unreachable_recipient" | "not_scheduled";
  message: string;
};

export type WhatsAppReminderScheduled = {
  scheduled: true;
  dedupeKey: string;
  fireAtISO: string;
  releaseAtISO: string;
  quietHoursShifted: boolean;
};

/**
 * Schedule one explicit reminder. The dedupe key is deterministic on
 * (recipient, fire time, message): a retried tool call cannot double-book
 * the same reminder, while a genuinely different request re-sends.
 */
export async function scheduleWhatsAppReminder({
  auth,
  userIdModelId,
  message,
  when,
  requesterName,
}: {
  auth: Authenticator;
  userIdModelId: number;
  /** The reminder text — goes into the template verbatim. */
  message: string;
  /** ISO 8601 date or datetime; a value with no zone is Asia/Kolkata. */
  when: string;
  /** The acting user's display name (the template's {{1}}). */
  requesterName: string;
}): Promise<
  Result<
    WhatsAppReminderScheduled | { scheduled: false; skipped: string },
    WhatsAppToolRefusal
  >
> {
  const parsedWhen = parseWhatsAppToolInstant(when);
  if (parsedWhen === null) {
    return new Err({
      code: "invalid_input",
      message:
        'Invalid "when": use ISO 8601 (e.g. 2026-11-24T17:00:00 or 2026-11-24; a time without an offset is read as Asia/Kolkata). The reminder must be a specific future moment.',
    });
  }
  const fireAt = parsedWhen.date;
  const releaseCandidate = shiftForWhatsAppQuietHours(fireAt);
  // The moment the user asked for: the time itself — a past time is a past
  // time even when the quiet-hours hold would move its release forward.
  // For a date alone it is that day's release (00:00, held to 08:00): the
  // reminder goes out that morning.
  const requestedMoment = parsedWhen.dateOnly ? releaseCandidate : fireAt;
  if (requestedMoment.getTime() < Date.now() - 60_000) {
    return new Err({
      code: "invalid_input",
      message:
        "The reminder time is in the past. Pick a future moment (check the current time in Asia/Kolkata).",
    });
  }

  const workspace = auth.getNonNullableWorkspace();

  // Targeting at schedule time: an unreachable teammate refuses NOW.
  const targeting = await resolveSendableBindingForUser(
    workspace.id,
    userIdModelId
  );
  if (targeting.isErr()) {
    return new Err({
      code: "unreachable_recipient",
      message: whatsappTargetingGuidance(targeting.error.skipReason),
    });
  }

  // Deterministic dedupe key (recipient, fire time, message).
  const digest = createHash("sha256")
    .update(`${userIdModelId}|${fireAt.toISOString()}|${message}`)
    .digest("hex")
    .slice(0, 16);
  const dedupeKey = `reminder-${userIdModelId}-${digest}`;

  const enqueued = await WhatsAppNotificationResource.enqueue(auth, {
    kind: "reminder",
    dedupeKey,
    releaseAt: releaseCandidate,
    payload: {
      userIdModelId,
      templateName: "task_reminder",
      bodyParams: [requesterName, message],
    },
  });
  if (enqueued.isErr()) {
    logger.error(
      { workspaceId: workspace.sId, dedupeKey, err: enqueued.error.message },
      "WhatsApp reminder scheduling failed"
    );
    return new Err({
      code: "not_scheduled",
      message: "Failed to schedule the reminder (persistence error).",
    });
  }
  const { notification, created } = enqueued.value;
  if (!created) {
    return new Ok({
      scheduled: false,
      skipped: "This exact reminder is already scheduled.",
    });
  }

  // The exact-timing delivery workflow (the sweep's release loop is the
  // backstop if this execution is ever lost).
  await launchWhatsAppScheduledReminderWorkflow({
    notificationModelId: notification.id,
    releaseAt: releaseCandidate,
  });

  return new Ok({
    scheduled: true,
    dedupeKey,
    fireAtISO: fireAt.toISOString(),
    releaseAtISO: releaseCandidate.toISOString(),
    quietHoursShifted: releaseCandidate.getTime() !== fireAt.getTime(),
  });
}

/** Send one document-collection request NOW (the agent's explicit action). */
export async function sendWhatsAppDocumentRequest({
  auth,
  userIdModelId,
  document,
  context,
  deadline,
}: {
  auth: Authenticator;
  userIdModelId: number;
  /** The document to collect (the template's {{1}}). */
  document: string;
  /** Why it is needed (the template's {{2}}). */
  context: string;
  /** ISO 8601 date or datetime; a value with no zone is Asia/Kolkata. */
  deadline: string;
}): Promise<Result<WhatsAppSendOutcome, WhatsAppToolRefusal>> {
  const parsedDeadline = parseWhatsAppToolInstant(deadline);
  if (parsedDeadline === null) {
    return new Err({
      code: "invalid_input",
      message:
        'Invalid "deadline": use ISO 8601 (e.g. 2026-11-24 or 2026-11-24T17:00:00+05:30).',
    });
  }

  const workspace = auth.getNonNullableWorkspace();
  const targeting = await resolveSendableBindingForUser(
    workspace.id,
    userIdModelId
  );
  if (targeting.isErr()) {
    return new Err({
      code: "unreachable_recipient",
      message: whatsappTargetingGuidance(targeting.error.skipReason),
    });
  }

  // A date-only deadline renders as the date — with no clock time.
  const deadlineLabel = parsedDeadline.dateOnly
    ? formatDateForTemplate(
        parsedDeadline.date,
        WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT
      )
    : formatDueDateForTemplate(
        parsedDeadline.date,
        WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT
      );

  const outcome = await sendWhatsAppTemplateToUserNow({
    auth,
    userIdModelId,
    kind: "agent_tool_document_request",
    templateName: "document_request",
    language: WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT,
    bodyParams: [document, context, deadlineLabel],
  });
  return new Ok(outcome);
}
