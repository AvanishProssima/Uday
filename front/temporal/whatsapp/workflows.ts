import type * as activities from "@app/temporal/whatsapp/activities";
import { proxyActivities, sleep } from "@temporalio/workflow";

import { TASK_ASSIGNMENT_DELAY_MS } from "./config";

// The two-way chat turn (ticket #462) lives in its own module. It is
// re-exported here because THIS file is the worker's workflow bundle entry
// point: a workflow the bundle does not export, Temporal cannot run.
export {
  whatsappAgentChatTurnWorkflow,
  whatsappReopenerWorkflow,
} from "./chat_workflows";

const {
  sendWhatsAppTaskAssignmentActivity,
  deliverWhatsAppNotificationRowActivity,
  sweepDueDateNotificationsActivity,
  releaseDueWhatsAppNotificationsActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { maximumAttempts: 2 },
});

/**
 * The WhatsApp notification workflows (ticket #461). One queue, four
 * workflows — plus, since ticket #462, the two-way chat turn
 * (`whatsappAgentChatTurnWorkflow`, re-exported above):
 *
 * - whatsappTaskAssignmentWorkflow — the immediate assignment ping (scope
 *   (b)): a short delay for the resource transaction's visibility, then
 *   the send. Idempotent per (workspace, task, assignee) via the workflow
 *   id AND the ledger dedupe key.
 * - whatsappScheduledReminderWorkflow — the exact-timing delivery of ONE
 *   queued row (explicit reminders; scope (a)): sleeps until the row's
 *   (already quiet-shifted) releaseAt, then claims+delivers. The sweep's
 *   release loop is the backstop if this execution is lost.
 * - whatsappDueDateSweepWorkflow — one run of the due-date sweep + release
 *   (scopes (c)+(d)); a Temporal SCHEDULE fires it every 15 minutes with
 *   overlap SKIP (the sandbox-reaper pattern — the worker boots the
 *   schedule, so a deploy arms it without an ops leg).
 */

export interface WhatsAppTaskAssignmentArgs {
  workspaceId: string;
  taskModelId: number;
  taskText: string;
  dueAtISO: string | null;
  assigneeUserIdModelId: number;
}

export async function whatsappTaskAssignmentWorkflow(
  args: WhatsAppTaskAssignmentArgs
): Promise<void> {
  await sleep(TASK_ASSIGNMENT_DELAY_MS);
  await sendWhatsAppTaskAssignmentActivity(args);
}

export async function whatsappScheduledReminderWorkflow({
  notificationModelId,
  releaseAtISO,
}: {
  notificationModelId: number;
  releaseAtISO: string;
}): Promise<void> {
  const releaseMs = Date.parse(releaseAtISO);
  const waitMs = Math.max(0, releaseMs - Date.now());
  // One sleep to the quiet-shifted release moment (temporal timers survive
  // worker restarts; multi-day sleeps are safe).
  if (waitMs > 0) {
    await sleep(waitMs);
  }
  await deliverWhatsAppNotificationRowActivity({ notificationModelId });
}

export async function whatsappDueDateSweepWorkflow(): Promise<void> {
  await sweepDueDateNotificationsActivity();
  await releaseDueWhatsAppNotificationsActivity({ limit: 100 });
}
