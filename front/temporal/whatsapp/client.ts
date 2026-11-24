import { getTemporalClientForFrontNamespace } from "@app/lib/temporal";
import type { WhatsAppChatTurnArgs } from "@app/lib/whatsapp/inbound_router";
import logger from "@app/logger/logger";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  WorkflowExecutionAlreadyStartedError,
  WorkflowIdReusePolicy,
} from "@temporalio/client";
import {
  whatsappAgentChatTurnWorkflow,
  whatsappReopenerWorkflow,
} from "./chat_workflows";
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
  const client = await getTemporalClientForFrontNamespace();
  const workflowId = `whatsapp-task-assigned-${workspaceId}-${taskModelId}-${assigneeUserIdModelId}`;
  try {
    await client.workflow.start(whatsappTaskAssignmentWorkflow, {
      args: [
        {
          workspaceId,
          taskModelId,
          taskText,
          dueAtISO,
          assigneeUserIdModelId,
        },
      ],
      taskQueue: QUEUE_NAME,
      workflowId,
      memo: { workspaceId, taskModelId },
    });
  } catch (e) {
    if (!(e instanceof WorkflowExecutionAlreadyStartedError)) {
      logger.warn(
        { workflowId, workspaceId, taskModelId, err: normalizeError(e) },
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

/**
 * Start the two-way chat turn for ONE inbound message (ticket #462).
 *
 * The workflow id is the inbound's Meta wamid, and a duplicate is rejected
 * WHILE THE TURN IS OPEN: Meta redelivers webhooks and the forwarder is
 * at-least-once, so a redelivery of a running turn starts nothing. The id
 * policy does not cover a turn that already finished (Temporal only refuses
 * an open duplicate) — that case is the forwarder's own event dedupe, one
 * layer up, and the ledger's fire-once reply keys one layer down.
 *
 * Unlike the Phase-1 launchers this one REPORTS failure: a chat turn that
 * never starts is a teammate left without an answer. Resolves false when
 * Temporal could not be reached; the ingest route then answers 5xx and the
 * forwarder redelivers (routing is idempotent).
 */
export async function launchWhatsAppChatTurnWorkflow(
  args: WhatsAppChatTurnArgs
): Promise<boolean> {
  const workflowId = `whatsapp-chat-${args.inbound.wamid}`;
  try {
    const client = await getTemporalClientForFrontNamespace();
    await client.workflow.start(whatsappAgentChatTurnWorkflow, {
      args: [args],
      taskQueue: QUEUE_NAME,
      workflowId,
      workflowIdReusePolicy: WorkflowIdReusePolicy.REJECT_DUPLICATE,
      memo: {
        workspaceId: args.workspaceId,
        threadModelId: args.threadModelId,
      },
    });
    return true;
  } catch (e) {
    if (e instanceof WorkflowExecutionAlreadyStartedError) {
      // This message's turn exists already (running or finished).
      return true;
    }
    logger.error(
      { workflowId, workspaceId: args.workspaceId, err: normalizeError(e) },
      "The WhatsApp chat turn could not be started (Temporal unreachable or refused)"
    );
    return false;
  }
}

/**
 * Start the Re-opener workflow for one failed chat reply (ticket #462,
 * probe finding F1). Fire-and-forget like the Phase-1 launchers: a Temporal
 * outage here is logged, and the next expiry (or the sender's next message)
 * re-evaluates — the caps live in the claim, so nothing can over-send. The
 * workflow id is the status event's id, duplicates rejected.
 */
export async function launchWhatsAppReopenerWorkflow({
  workspaceId,
  userId,
  threadModelId,
  eventId,
}: {
  workspaceId: string;
  userId: string;
  threadModelId: number;
  eventId: string;
}): Promise<void> {
  const workflowId = `whatsapp-reopener-${eventId}`;
  try {
    const client = await getTemporalClientForFrontNamespace();
    await client.workflow.start(whatsappReopenerWorkflow, {
      args: [{ workspaceId, userId, threadModelId }],
      taskQueue: QUEUE_NAME,
      workflowId,
      workflowIdReusePolicy: WorkflowIdReusePolicy.REJECT_DUPLICATE,
      memo: { workspaceId, threadModelId },
    });
  } catch (e) {
    if (!(e instanceof WorkflowExecutionAlreadyStartedError)) {
      logger.warn(
        { workflowId, workspaceId, threadModelId, err: normalizeError(e) },
        "Failed starting the WhatsApp re-opener workflow"
      );
    }
  }
}
