import { Authenticator, hasFeatureFlag } from "@app/lib/auth";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { ProjectTaskResource } from "@app/lib/resources/project_task_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { WHATSAPP_INTEGRATION_FLAG } from "@app/lib/whatsapp/send_ledger";
import {
  formatWhatsAppDigestParam,
  sendWhatsAppTemplateToUserNow,
  WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT,
  type WhatsAppSendOutcome,
  type WhatsAppSkipReason,
  whatsappBindingSkipReason,
} from "@app/lib/whatsapp/send_service";
import {
  isWhatsAppCatalogTemplateName,
  whatsappTaskTitleParam,
} from "@app/lib/whatsapp/templates";
import {
  formatDueDateForTemplate,
  istDateKey,
  istWallClockToday,
  isWithinWhatsAppQuietHours,
  shiftForWhatsAppQuietHours,
  WHATSAPP_QUIET_HOURS_END_HOUR,
} from "@app/lib/whatsapp/whatsapp_time";
import logger from "@app/logger/logger";
import {
  isNumber,
  isString,
  isStringArray,
} from "@app/types/shared/utils/general";
import type { WhatsAppNotificationKindType } from "@app/types/whatsapp";

/**
 * The due-date sweep (ticket #461, scope (c)) + the release loop (scope
 * (d)) — the logic the singleton temporal schedule drives every 15 minutes
 * (the front/temporal/project_task precedent, decision #428: "the existing
 * pod-tasks due-window filtering was purpose-built for this scan").
 *
 * Sweep windows (schedule-time, all releaseAt values quiet-shifted):
 * - 24h-before: the reminder moment (dueAt - 24h) is at hand — up to 30
 *   minutes ahead, up to LATE_SCAN_TOLERANCE_MS behind; releaseAt = that
 *   moment (now-bounded), quiet-shifted. Dedupe `task-24h-<taskId>-
 *   <dueAtISO>` (the dueAt is part of the key: re-dating re-arms; the same
 *   date never double-fires).
 * - at-due: the due moment is at hand — up to 15 minutes ahead, up to
 *   LATE_SCAN_TOLERANCE_MS behind. Dedupe `task-atdue-<taskId>-<dueAtISO>`.
 * - due-soon digest: per assignee, every open task due within 24h
 *   aggregated into ONE message (decision #428: "daily due-soon digest for
 *   due-date noise"), dedupe `digest-<userId>-<IST day>`, releaseAt = the
 *   digest moment (today ${QUIET_END+0.5h} IST; "now" once that has
 *   passed today).
 *
 * Release: claim due queue rows (the atomic claim makes the per-reminder
 * workflow and this backstop mutually safe), re-check the row's task and
 * the recipient at release time (either may have changed since
 * scheduling), and re-queue rows that land inside quiet hours at delivery
 * time. Every skip carries a reason — the sweep result surfaces them,
 * never silent.
 */

const HOUR_MS = 3_600_000;
/** How early a tick may catch a moment: 2 ticks at the 15-min cadence. */
const EARLY_SCAN_TOLERANCE_MS = 30 * 60_000;
/**
 * How late a tick may catch a moment. The Temporal schedule does not catch
 * up runs it missed (a deploy, a short outage), so the tick after the gap
 * is the only chance to schedule what fell inside it: within this
 * tolerance a reminder goes out late instead of never. Beyond it the
 * reminder is dropped — and the digest is unaffected either way.
 */
const LATE_SCAN_TOLERANCE_MS = 2 * HOUR_MS;
const AT_DUE_EARLY_MS = 15 * 60_000;
/** The digest lands shortly after quiet hours end (08:30 IST). */
const DIGEST_MINUTE_AFTER_QUIET_END = 30;
export const MAX_DELIVERY_ATTEMPTS = 3;

export interface WhatsAppSweepScheduleOutcome {
  kind: "due_sweep_24h" | "due_sweep_at_due" | "due_digest";
  dedupeKey: string;
  releaseAtISO: string;
  created: boolean;
}

/** A due-soon digest that was not scheduled: the assignee cannot be messaged, and why. */
export interface WhatsAppDigestSkip {
  workspaceId: string;
  userIdModelId: number;
  reason: WhatsAppSkipReason;
}

export interface WhatsAppSweepReleasedOutcome {
  dedupeKey: string;
  kind: WhatsAppNotificationKindType;
  outcome: WhatsAppSendOutcome;
}

export interface WhatsAppSweepResult {
  scannedWorkspaces: number;
  scheduled: WhatsAppSweepScheduleOutcome[];
  released: WhatsAppSweepReleasedOutcome[];
  skippedWorkspaces: {
    workspaceId: string;
    reason: "workspace_missing" | "feature_disabled";
  }[];
  skippedDigests: WhatsAppDigestSkip[];
}

interface SweepTask {
  taskModelId: number;
  userIdModelId: number;
  text: string;
  dueAt: Date;
}

async function fetchDueTasksForWorkspace({
  workspaceModelId,
  now,
}: {
  workspaceModelId: number;
  now: Date;
}): Promise<SweepTask[]> {
  const tasks = await ProjectTaskResource.listOpenAssignedDueBy(
    workspaceModelId,
    new Date(now.getTime() + 24 * HOUR_MS)
  );
  // The query guarantees an assignee and a due date; narrow again here
  // without casts (the resource type still admits null).
  return tasks.flatMap((task) =>
    task.userId === null || task.dueAt === null
      ? []
      : [
          {
            taskModelId: task.id,
            userIdModelId: task.userId,
            text: task.text,
            dueAt: task.dueAt,
          },
        ]
  );
}

/**
 * The due-soon digest moment for "today": today's 08:30 IST, or `now` once
 * that moment has passed (a digest discovered late in the day still goes
 * out — tomorrow's carries the rest).
 */
export function digestReleaseAt(now: Date): Date {
  const digestMoment = istWallClockToday(
    now,
    WHATSAPP_QUIET_HOURS_END_HOUR,
    DIGEST_MINUTE_AFTER_QUIET_END
  );
  return digestMoment.getTime() > now.getTime() ? digestMoment : now;
}

/**
 * A due-date reminder's payload: the send, plus the task identity the
 * release re-checks (the row may sit in the queue for hours).
 */
function dueReminderPayload(
  task: SweepTask,
  dueLabel: string
): Record<string, unknown> {
  return {
    taskModelId: task.taskModelId,
    dueAtISO: task.dueAt.toISOString(),
    userIdModelId: task.userIdModelId,
    templateName: "task_due_soon",
    bodyParams: [whatsappTaskTitleParam(task.text), dueLabel],
  };
}

/**
 * The sweep's scheduling half: scan every connected workspace and insert
 * the fire-once queue rows. Cheap per tick — the unique index absorbs
 * re-scans (created: false).
 */
export async function sweepWhatsAppDueDates({
  now = new Date(),
  workspaceModelIds,
}: {
  now?: Date;
  /** Test/filter seam: restrict the scan to these workspaces (undefined = all). */
  workspaceModelIds?: number[];
} = {}): Promise<WhatsAppSweepResult> {
  const result: WhatsAppSweepResult = {
    scannedWorkspaces: 0,
    scheduled: [],
    released: [],
    skippedWorkspaces: [],
    skippedDigests: [],
  };

  const liveConnections = await WhatsAppConnectionResource.listAllLive();
  const connections = workspaceModelIds
    ? liveConnections.filter((connection) =>
        workspaceModelIds.includes(connection.workspaceId)
      )
    : liveConnections;
  // One read for every workspace the sweep will visit — not one per connection.
  const workspacesById = new Map(
    (
      await WorkspaceResource.fetchByModelIds(
        connections.map((connection) => connection.workspaceId)
      )
    ).map((workspace) => [workspace.id, workspace] as const)
  );

  for (const connection of connections) {
    const workspace = workspacesById.get(connection.workspaceId);
    if (!workspace) {
      result.skippedWorkspaces.push({
        workspaceId: String(connection.workspaceId),
        reason: "workspace_missing",
      });
      continue;
    }
    const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);
    const featureEnabled = await hasFeatureFlag(
      auth,
      WHATSAPP_INTEGRATION_FLAG
    );
    if (!featureEnabled) {
      result.skippedWorkspaces.push({
        workspaceId: workspace.sId,
        reason: "feature_disabled",
      });
      continue;
    }
    result.scannedWorkspaces++;

    const tasks = await fetchDueTasksForWorkspace({
      workspaceModelId: workspace.id,
      now,
    });
    const nowMs = now.getTime();

    // 24h-before + at-due windows, per task.
    for (const task of tasks) {
      const dueAtMs = task.dueAt.getTime();
      const reminderMomentMs = dueAtMs - 24 * HOUR_MS;
      const dueLabel = formatDueDateForTemplate(
        task.dueAt,
        WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT
      );

      if (
        dueAtMs > nowMs &&
        reminderMomentMs >= nowMs - LATE_SCAN_TOLERANCE_MS &&
        reminderMomentMs <= nowMs + EARLY_SCAN_TOLERANCE_MS
      ) {
        await scheduleRow(workspace.id, {
          kind: "due_sweep_24h",
          dedupeKey: `task-24h-${task.taskModelId}-${task.dueAt.toISOString()}`,
          releaseCandidate: new Date(Math.max(reminderMomentMs, nowMs)),
          result,
          payload: dueReminderPayload(task, dueLabel),
        });
      }

      const atDueStartMs = nowMs - LATE_SCAN_TOLERANCE_MS;
      const atDueEndMs = nowMs + AT_DUE_EARLY_MS;
      if (dueAtMs >= atDueStartMs && dueAtMs <= atDueEndMs) {
        await scheduleRow(workspace.id, {
          kind: "due_sweep_at_due",
          dedupeKey: `task-atdue-${task.taskModelId}-${task.dueAt.toISOString()}`,
          releaseCandidate: new Date(Math.max(dueAtMs, nowMs)),
          result,
          payload: dueReminderPayload(task, dueLabel),
        });
      }
    }

    // The due-soon digest, per assignee (due within the next 24h).
    const dueSoonByUser = new Map<number, SweepTask[]>();
    for (const task of tasks) {
      if (task.dueAt.getTime() >= nowMs) {
        const assigneeTasks = dueSoonByUser.get(task.userIdModelId);
        if (assigneeTasks === undefined) {
          dueSoonByUser.set(task.userIdModelId, [task]);
        } else {
          assigneeTasks.push(task);
        }
      }
    }
    if (dueSoonByUser.size === 0) {
      continue;
    }

    // Targeting pre-check at SCHEDULE time: an assignee who cannot be
    // messaged gets no digest row (their reason is surfaced in the sweep
    // result). One binding read and one membership read for every assignee
    // of the workspace — not one query per assignee.
    const assigneeIds = [...dueSoonByUser.keys()];
    const bindings =
      await WhatsAppPhoneBindingResource.listLiveByWorkspaceAndUserModelIds({
        workspaceModelId: workspace.id,
        userModelIds: assigneeIds,
      });
    const memberIds = await MembershipResource.listActiveUserModelIds({
      workspaceModelId: workspace.id,
      userModelIds: assigneeIds,
    });
    for (const [userIdModelId, userTasks] of dueSoonByUser) {
      const skipReason =
        whatsappBindingSkipReason(bindings.get(userIdModelId) ?? null) ??
        (memberIds.has(userIdModelId) ? null : "no_membership");
      if (skipReason !== null) {
        result.skippedDigests.push({
          workspaceId: workspace.sId,
          userIdModelId,
          reason: skipReason,
        });
        continue;
      }
      const param = formatWhatsAppDigestParam(
        userTasks.map((task) => ({
          title: task.text,
          dueLabel: formatDueDateForTemplate(
            task.dueAt,
            WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT
          ),
        }))
      );
      await scheduleRow(workspace.id, {
        kind: "due_digest",
        dedupeKey: `digest-${userIdModelId}-${istDateKey(now)}`,
        releaseCandidate: digestReleaseAt(now),
        result,
        payload: {
          userIdModelId,
          templateName: "task_digest",
          bodyParams: [param],
        },
      });
    }
  }

  return result;
}

async function scheduleRow(
  workspaceModelId: number,
  {
    kind,
    dedupeKey,
    releaseCandidate,
    payload,
    result,
  }: {
    kind: WhatsAppSweepScheduleOutcome["kind"];
    dedupeKey: string;
    releaseCandidate: Date;
    payload: Record<string, unknown>;
    result: WhatsAppSweepResult;
  }
): Promise<void> {
  // Hold-and-release at schedule time (scope (d)): the releaseAt is stored
  // already quiet-shifted.
  const releaseAt = shiftForWhatsAppQuietHours(releaseCandidate);
  const enqueued =
    await WhatsAppNotificationResource.enqueueForWorkspaceModelId(
      workspaceModelId,
      { kind, dedupeKey, releaseAt, payload }
    );
  if (enqueued.isErr()) {
    logger.error(
      { workspaceModelId, dedupeKey, err: enqueued.error.message },
      "WhatsApp sweep scheduling failed"
    );
    return;
  }
  result.scheduled.push({
    kind,
    dedupeKey,
    releaseAtISO: enqueued.value.notification.releaseAt.toISOString(),
    created: enqueued.value.created,
  });
}

/**
 * The release half: claim due rows and deliver them through the send
 * service (the row's task and the recipient are re-checked at release —
 * either may have changed since scheduling).
 */
export async function releaseDueWhatsAppNotifications({
  now = new Date(),
  limit = 50,
}: {
  now?: Date;
  limit?: number;
} = {}): Promise<WhatsAppSweepReleasedOutcome[]> {
  const claimed = await WhatsAppNotificationResource.claimDue({ now, limit });
  const released: WhatsAppSweepReleasedOutcome[] = [];
  for (const row of claimed) {
    const outcome = await deliverWhatsAppNotificationRow(row);
    released.push({ dedupeKey: row.dedupeKey, kind: row.kind, outcome });
  }
  return released;
}

/**
 * The release-time re-check of a due-date reminder's task. The row can sit
 * in the queue for hours (quiet hours, a retry back-off, an outage
 * backlog): the task may no longer be the assignee's to do, or no longer
 * be due when the reminder says. Returns null for rows that are not
 * due-date reminders (explicit reminders and digests carry no task) and
 * for tasks that still match what was scheduled.
 */
async function dueReminderTaskSkipReason(
  row: WhatsAppNotificationResource
): Promise<WhatsAppSkipReason | null> {
  const { taskModelId, dueAtISO } = row.payloadRecord;
  // Only due-date reminders carry a task identity.
  if (!isNumber(taskModelId) || !isString(dueAtISO)) {
    return null;
  }
  const task = await ProjectTaskResource.fetchLiveByModelIdForWorkspaceModelId({
    workspaceModelId: row.workspaceId,
    taskModelId,
  });
  if (task === null) {
    return "task_deleted";
  }
  if (task.status === "done") {
    return "task_done";
  }
  if (task.userId !== row.payloadRecord.userIdModelId) {
    return "task_reassigned";
  }
  if (task.dueAt === null || task.dueAt.toISOString() !== dueAtISO) {
    return "task_rescheduled";
  }
  return null;
}

/**
 * Deliver ONE claimed row. Shared by the sweep's release loop and the
 * per-reminder workflow (the atomic claim makes them mutually safe).
 */
export async function deliverWhatsAppNotificationRow(
  row: WhatsAppNotificationResource
): Promise<WhatsAppSendOutcome> {
  const [workspace] = await WorkspaceResource.fetchByModelIds([
    row.workspaceId,
  ]);
  if (!workspace) {
    await row.markSkipped("workspace_missing");
    return { outcome: "skipped", reason: "workspace_missing" };
  }

  const { userIdModelId, templateName, bodyParams } = row.payloadRecord;
  if (
    !isNumber(userIdModelId) ||
    !isWhatsAppCatalogTemplateName(templateName) ||
    !isStringArray(bodyParams) ||
    bodyParams.length === 0
  ) {
    await row.markSkipped("corrupt_payload");
    return { outcome: "skipped", reason: "corrupt_payload" };
  }

  // A due-date reminder whose task is done, reassigned, re-dated or
  // deleted is skipped outright — there is nothing left to hold for.
  const taskSkipReason = await dueReminderTaskSkipReason(row);
  if (taskSkipReason !== null) {
    await row.markSkipped(taskSkipReason);
    return { outcome: "skipped", reason: taskSkipReason };
  }

  // Quiet re-check at delivery: a row whose releaseAt passed while the
  // system was quiet (downtime over 21:00) re-queues to the next 08:00.
  if (isWithinWhatsAppQuietHours(new Date())) {
    const releaseAt = shiftForWhatsAppQuietHours(new Date());
    await row.requeue(releaseAt);
    return { outcome: "skipped", reason: "quiet_hours" };
  }

  const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);

  const outcome = await sendWhatsAppTemplateToUserNow({
    auth,
    userIdModelId,
    kind: row.kind,
    templateName,
    bodyParams,
    dedupeKey: row.dedupeKey,
  });

  if (outcome.outcome === "sent") {
    await row.markSent(outcome.wamid);
  } else if (outcome.outcome === "skipped") {
    await row.markSkipped(
      outcome.detail ? `${outcome.reason}: ${outcome.detail}` : outcome.reason
    );
  } else if (outcome.retryable && row.attempts + 1 < MAX_DELIVERY_ATTEMPTS) {
    // Transient failure: back off one tick and retry within the budget.
    await row.requeue(new Date(Date.now() + 15 * 60_000));
  } else {
    await row.markFailed(outcome.error);
  }
  return outcome;
}
