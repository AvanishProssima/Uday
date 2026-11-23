import {
  deliverWhatsAppNotificationRow,
  releaseDueWhatsAppNotifications,
  sweepWhatsAppDueDates,
} from "@app/lib/whatsapp/due_sweep";
import { sendWhatsAppTaskAssignmentActivity } from "@app/lib/whatsapp/task_notifications";

// Re-exported so the temporal activity interface (proxyActivities) carries
// it — the workflow calls it through the queue's activity surface.
export { sendWhatsAppTaskAssignmentActivity };

import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import logger from "@app/logger/logger";

/**
 * The WhatsApp queue's activities (ticket #461) — thin wrappers over the
 * lib logic (send_service / due_sweep / task_notifications) so the workflows
 * file stays import-light and the logic stays unit-testable.
 */

export async function sweepDueDateNotificationsActivity(): Promise<void> {
  const result = await sweepWhatsAppDueDates();
  // The sweep result carries every scheduled/skipped outcome — log it as
  // the run's evidence (the ticket: skipped sends are surfaced, never
  // silent).
  logger.info(
    {
      scannedWorkspaces: result.scannedWorkspaces,
      scheduled: result.scheduled.length,
      created: result.scheduled.filter((s) => s.created).length,
      skippedWorkspaces: result.skippedWorkspaces,
    },
    "WhatsApp due-date sweep scheduling complete"
  );
}

export async function releaseDueWhatsAppNotificationsActivity({
  limit,
}: {
  limit: number;
}): Promise<void> {
  const released = await releaseDueWhatsAppNotifications({ limit });
  const skipped = released.filter((r) => r.outcome.outcome === "skipped");
  logger.info(
    {
      released: released.length,
      sent: released.filter((r) => r.outcome.outcome === "sent").length,
      skipped: skipped.map((r) => ({
        dedupeKey: r.dedupeKey,
        reason: r.outcome.outcome === "skipped" ? r.outcome.reason : undefined,
      })),
    },
    "WhatsApp notification release complete"
  );
}

export async function deliverWhatsAppNotificationRowActivity({
  notificationModelId,
}: {
  notificationModelId: number;
}): Promise<void> {
  const row =
    await WhatsAppNotificationResource.fetchByNotificationModelId(
      notificationModelId
    );
  if (!row) {
    logger.info(
      { notificationModelId },
      "WhatsApp notification row gone before delivery"
    );
    return;
  }
  // The row may have been claimed (and even delivered) by the sweep's
  // release backstop between scheduling and this workflow's wake-up: only
  // rows in `sending` state are ours to deliver.
  if (row.status !== "sending") {
    logger.info(
      { notificationModelId, status: row.status },
      "WhatsApp notification row not claimable (already handled)"
    );
    return;
  }
  const outcome = await deliverWhatsAppNotificationRow(row);
  logger.info(
    { notificationModelId, outcome },
    "WhatsApp scheduled reminder delivered"
  );
}
