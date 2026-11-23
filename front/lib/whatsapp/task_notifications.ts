import { Authenticator, hasFeatureFlag } from "@app/lib/auth";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { WHATSAPP_INTEGRATION_FLAG } from "@app/lib/whatsapp/send_ledger";
import { sendWhatsAppTemplateToUserNow } from "@app/lib/whatsapp/send_service";
import { whatsappTaskTitleParam } from "@app/lib/whatsapp/templates";
import { formatDueDateForTemplate } from "@app/lib/whatsapp/whatsapp_time";
import logger from "@app/logger/logger";
import { launchWhatsAppTaskAssignmentWorkflow } from "@app/temporal/whatsapp/client";

/**
 * Task Notifications — the assignment event source (ticket #461, scope (b),
 * decision #428: "the event source for assignment lives in the task-update
 * path — tasks today have assignees, not mentions").
 *
 * `maybeNotifyWhatsAppTaskAssigned` is the hook the task-write paths call
 * fire-and-forget (ProjectTaskResource.makeNew + updateWithVersion, the two
 * choke points where `userId` changes). It launches the per-assignment
 * temporal workflow (notifications must never block or fail the task
 * write) — but only for a workspace that can send on WhatsApp: the flag is
 * OFF by default, and a task write there must not cost a workflow whose
 * only job is to find that out. The workflow sleeps briefly (transaction
 * visibility — the hook fires inside the resource's transaction boundary)
 * and the activity below sends the immediate `task_assigned` template ping
 * through the send service (all gates: flag, connection, targeting, cap,
 * STOP).
 *
 * Exactly-once: the workflow id is unique per (workspace, task, assignee)
 * and the send carries the ledger dedupe key `task-assigned-<task>-<user>`
 * — a re-fired event is skipped as duplicate_send, never double-pinged.
 */

export function maybeNotifyWhatsAppTaskAssigned({
  workspaceId,
  taskModelId,
  taskText,
  dueAt,
  assigneeUserIdModelId,
  previousUserIdModelId,
}: {
  workspaceId: string;
  taskModelId: number;
  taskText: string;
  dueAt: Date | null;
  assigneeUserIdModelId: number | null;
  previousUserIdModelId?: number | null;
}): void {
  if (assigneeUserIdModelId === null) {
    return;
  }
  if (
    previousUserIdModelId !== undefined &&
    assigneeUserIdModelId === previousUserIdModelId
  ) {
    return;
  }
  // Fire-and-forget: a WhatsApp or Temporal outage must never fail a task write.
  void launchAssignmentWorkflow({
    workspaceId,
    taskModelId,
    taskText,
    dueAt,
    assigneeUserIdModelId,
  }).catch((err) => {
    logger.warn(
      { workspaceId, taskModelId, err },
      "WhatsApp task-assignment notification launch failed"
    );
  });
}

/** Whether the workspace has the WhatsApp integration enabled with a live connection. */
async function canNotifyOnWhatsApp(workspaceId: string): Promise<boolean> {
  const [workspace] = await WorkspaceResource.fetchByIds([workspaceId]);
  if (!workspace) {
    return false;
  }
  const auth = await Authenticator.internalAdminForWorkspace(workspaceId);
  if (!(await hasFeatureFlag(auth, WHATSAPP_INTEGRATION_FLAG))) {
    return false;
  }
  return (await WhatsAppConnectionResource.fetchForWorkspace(auth)) !== null;
}

async function launchAssignmentWorkflow(args: {
  workspaceId: string;
  taskModelId: number;
  taskText: string;
  dueAt: Date | null;
  assigneeUserIdModelId: number;
}): Promise<void> {
  if (!(await canNotifyOnWhatsApp(args.workspaceId))) {
    return;
  }
  await launchWhatsAppTaskAssignmentWorkflow({
    workspaceId: args.workspaceId,
    taskModelId: args.taskModelId,
    taskText: args.taskText,
    dueAtISO: args.dueAt ? args.dueAt.toISOString() : null,
    assigneeUserIdModelId: args.assigneeUserIdModelId,
  });
}

/** The template's due-date parameter — honest when the task has none. */
export function assignmentDueParam(dueAt: Date | null): string {
  // The template reads `... and it is due by {{2}}.` — the fallback has to
  // complete that sentence.
  return dueAt
    ? formatDueDateForTemplate(dueAt, "en")
    : "a date that has not been set yet — check the app for details";
}

/**
 * The temporal activity (front/temporal/whatsapp): resolve the workspace,
 * build its Authenticator and send the immediate assignment ping.
 */
export async function sendWhatsAppTaskAssignmentActivity({
  workspaceId,
  taskModelId,
  taskText,
  dueAtISO,
  assigneeUserIdModelId,
}: {
  workspaceId: string;
  taskModelId: number;
  taskText: string;
  dueAtISO: string | null;
  assigneeUserIdModelId: number;
}): Promise<void> {
  const [workspace] = await WorkspaceResource.fetchByIds([workspaceId]);
  if (!workspace) {
    logger.info(
      { workspaceId, taskModelId },
      "WhatsApp assignment ping: workspace gone — skipped"
    );
    return;
  }
  const auth = await Authenticator.internalAdminForWorkspace(workspaceId);
  const outcome = await sendWhatsAppTemplateToUserNow({
    auth,
    userIdModelId: assigneeUserIdModelId,
    kind: "task_assignment",
    templateName: "task_assigned",
    // Task text is unbounded, possibly multi-line content: it rides the
    // ping as a flattened, bounded title.
    bodyParams: [
      whatsappTaskTitleParam(taskText),
      assignmentDueParam(dueAtISO ? new Date(dueAtISO) : null),
    ],
    dedupeKey: `task-assigned-${taskModelId}-${assigneeUserIdModelId}`,
  });
  logger.info(
    { workspaceId, taskModelId, assigneeUserIdModelId, outcome },
    "WhatsApp task-assignment ping outcome"
  );
}
