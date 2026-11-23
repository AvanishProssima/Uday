import { getTemporalClientForFrontNamespace } from "@app/lib/temporal";
import logger from "@app/logger/logger";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";

import {
  QUEUE_NAME,
  SWEEP_INTERVAL_MINUTES,
  SWEEP_SCHEDULE_ID,
} from "./config";
import {
  whatsappDueDateSweepWorkflow,
  whatsappScheduledReminderWorkflow,
  whatsappTaskAssignmentWorkflow,
} from "./workflows";

/**
 * The WhatsApp queue's launch surface (ticket #461). All launches are
 * fire-and-forget safe: a temporal outage must never fail the task write,
 * the agent tool call or the worker boot.
 */

/**
 * The immediate task-assignment ping (scope (b)). The workflow id carries
 * the (workspace, task, assignee) triple — a re-fired event for the same
 * assignment is a no-op (AlreadyStarted), and the ledger dedupe key inside
 * the send path is the second layer.
 */
export async function launchWhatsAppTaskAssignmentWorkflow({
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
  const client = await getTemporalClientForFrontNamespace();
  const workflowId = `whatsapp-task-assigned-${workspaceSId}-${taskModelId}-${assigneeUserIdModelId}`;
  try {
    await client.workflow.start(whatsappTaskAssignmentWorkflow, {
      args: [
        {
          workspaceSId,
          taskModelId,
          taskText,
          dueAtISO,
          assigneeUserIdModelId,
        },
      ],
      taskQueue: QUEUE_NAME,
      workflowId,
      memo: { workspaceId: workspaceSId, taskModelId },
    });
  } catch (e) {
    if (!(e instanceof WorkflowExecutionAlreadyStartedError)) {
      logger.warn(
        { workflowId, workspaceSId, taskModelId, err: normalizeError(e) },
        "Failed starting WhatsApp task-assignment workflow"
      );
    }
  }
}

/**
 * The exact-timing launch for ONE queued notification (explicit reminders;
 * scope (a)). `releaseAtISO` is the row's already-quiet-shifted instant.
 */
export async function launchWhatsAppScheduledReminderWorkflow({
  notificationModelId,
  releaseAt,
}: {
  notificationModelId: number;
  releaseAt: Date;
}): Promise<void> {
  const client = await getTemporalClientForFrontNamespace();
  const workflowId = `whatsapp-reminder-${notificationModelId}`;
  try {
    await client.workflow.start(whatsappScheduledReminderWorkflow, {
      args: [
        {
          notificationModelId,
          releaseAtISO: releaseAt.toISOString(),
        },
      ],
      taskQueue: QUEUE_NAME,
      workflowId,
      memo: { notificationModelId },
    });
  } catch (e) {
    if (!(e instanceof WorkflowExecutionAlreadyStartedError)) {
      // Non-fatal: the sweep's release loop delivers overdue rows anyway.
      logger.warn(
        { workflowId, notificationModelId, err: normalizeError(e) },
        "Failed starting WhatsApp scheduled-reminder workflow"
      );
    }
  }
}

/**
 * Arm the global due-date sweep: a Temporal schedule firing every
 * SWEEP_INTERVAL_MINUTES with overlap SKIP. Called from the worker's boot
 * (the sandbox-reaper pattern) — deploying the worker arms the sweep;
 * ScheduleAlreadyRunning keeps re-boots idempotent.
 */
export async function ensureWhatsAppSweepSchedule(): Promise<void> {
  const client = await getTemporalClientForFrontNamespace();
  try {
    await client.schedule.create({
      action: {
        type: "startWorkflow",
        workflowType: whatsappDueDateSweepWorkflow,
        args: [],
        taskQueue: QUEUE_NAME,
      },
      scheduleId: SWEEP_SCHEDULE_ID,
      policies: {
        overlap: ScheduleOverlapPolicy.SKIP,
      },
      spec: {
        intervals: [{ every: `${SWEEP_INTERVAL_MINUTES}m` }],
      },
    });
    logger.info(
      { scheduleId: SWEEP_SCHEDULE_ID },
      "WhatsApp due-date sweep schedule armed"
    );
  } catch (err) {
    if (!(err instanceof ScheduleAlreadyRunning)) {
      logger.error(
        { scheduleId: SWEEP_SCHEDULE_ID, err: normalizeError(err) },
        "Failed arming the WhatsApp due-date sweep schedule"
      );
    }
  }
}
