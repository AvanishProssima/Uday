import { Authenticator } from "@app/lib/auth";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { sendWhatsAppTemplateToUserNow } from "@app/lib/whatsapp/send_service";
import { formatDueDateForTemplate } from "@app/lib/whatsapp/whatsapp_time";
import logger from "@app/logger/logger";

/**
 * Task Notifications — the assignment event source (ticket #461, scope (b),
 * decision #428: "the event source for assignment lives in the task-update
 * path — tasks today have assignees, not mentions").
 *
 * `maybeNotifyWhatsAppTaskAssigned` is the hook the task-write paths call
 * fire-and-forget (ProjectTaskResource.makeNew + updateWithVersion, the two
 * choke points where `userId` changes). It launches the per-assignment
 * temporal workflow (notifications must never block or fail the task
 * write); the workflow sleeps briefly (transaction visibility — the hook
 * fires inside the resource's transaction boundary) and the activity below
 * sends the immediate `task_assigned` template ping through the send
 * service (all gates: flag, connection, targeting, cap, STOP).
 *
 * Exactly-once: the workflow id is unique per (workspace, task, assignee)
 * and the send carries the ledger dedupe key `task-assigned-<task>-<user>`
 * — a re-fired event is skipped as duplicate_send, never double-pinged.
 */

export function maybeNotifyWhatsAppTaskAssigned({
  workspaceSId,
  taskModelId,
  taskText,
  dueAt,
  assigneeUserIdModelId,
  previousUserIdModelId,
}: {
  workspaceSId: string;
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
  // Fire-and-forget: a WhatsApp outage must never fail a task write.
  void launchAssignmentWorkflow({
    workspaceSId,
    taskModelId,
    taskText,
    dueAt,
    assigneeUserIdModelId,
  }).catch((err) => {
    logger.warn(
      { workspaceSId, taskModelId, err },
      "WhatsApp task-assignment notification launch failed"
    );
  });
}

async function launchAssignmentWorkflow(args: {
  workspaceSId: string;
  taskModelId: number;
  taskText: string;
  dueAt: Date | null;
  assigneeUserIdModelId: number;
}): Promise<void> {
  // Imported lazily so the resource layer never pulls the temporal client
  // (and its connection machinery) at module-load time.
  const { launchWhatsAppTaskAssignmentWorkflow } = await import(
    "@app/temporal/whatsapp/client"
  );
  await launchWhatsAppTaskAssignmentWorkflow({
    workspaceSId: args.workspaceSId,
    taskModelId: args.taskModelId,
    taskText: args.taskText,
    dueAtISO: args.dueAt ? args.dueAt.toISOString() : null,
    assigneeUserIdModelId: args.assigneeUserIdModelId,
  });
}

/** The template's due-date parameter — honest when the task has none. */
export function assignmentDueParam(dueAt: Date | null): string {
  return dueAt
    ? formatDueDateForTemplate(dueAt, "en")
    : "no due date yet — check the app for details";
}

/**
 * The temporal activity (front/temporal/whatsapp): resolve the workspace,
 * build its Authenticator and send the immediate assignment ping.
 */
export async function sendWhatsAppTaskAssignmentActivity({
  workspaceSId,
  taskModelId,
  taskText,
  dueAtISO,
  assigneeUserIdModelId,
}: {
  workspaceSId: string;
  taskModelId: number;
  taskText: string;
  dueAtISO: string | null;
  assigneeUserIdModelId: number;
}): Promise<void> {
  const [workspace] = await WorkspaceResource.fetchByIds([workspaceSId]);
  if (!workspace) {
    logger.info(
      { workspaceSId, taskModelId },
      "WhatsApp assignment ping: workspace gone — skipped"
    );
    return;
  }
  const auth = await Authenticator.internalAdminForWorkspace(workspaceSId);
  const outcome = await sendWhatsAppTemplateToUserNow({
    auth,
    userIdModelId: assigneeUserIdModelId,
    kind: "task_assignment",
    templateName: "task_assigned",
    bodyParams: [
      taskText,
      assignmentDueParam(dueAtISO ? new Date(dueAtISO) : null),
    ],
    dedupeKey: `task-assigned-${taskModelId}-${assigneeUserIdModelId}`,
  });
  logger.info(
    { workspaceSId, taskModelId, assigneeUserIdModelId, outcome },
    "WhatsApp task-assignment ping outcome"
  );
}
