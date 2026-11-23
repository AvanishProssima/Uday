import { Authenticator, hasFeatureFlag } from "@app/lib/auth";
import { ProjectTaskModel } from "@app/lib/resources/storage/models/project_task";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import {
  formatWhatsAppDigestParam,
  resolveSendableBindingForUser,
  sendWhatsAppTemplateToUserNow,
  WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT,
  type WhatsAppSendOutcome,
  type WhatsAppSkipReason,
} from "@app/lib/whatsapp/send_service";
import {
  formatDueDateForTemplate,
  istDateKey,
  istWallClockToday,
  isWithinWhatsAppQuietHours,
  shiftForWhatsAppQuietHours,
  WHATSAPP_QUIET_HOURS_END_HOUR,
} from "@app/lib/whatsapp/whatsapp_time";
import logger from "@app/logger/logger";
import { Op } from "sequelize";

/**
 * The due-date sweep (ticket #461, scope (c)) + the release loop (scope
 * (d)) — the logic the singleton temporal schedule drives every 15 minutes
 * (the front/temporal/project_task precedent, decision #428: "the existing
 * pod-tasks due-window filtering was purpose-built for this scan").
 *
 * Sweep windows (schedule-time, all releaseAt values quiet-shifted):
 * - 24h-before: tasks due within [now+23.5h, now+24h] — the reminder
 *   moment (dueAt - 24h) has just arrived; releaseAt = that moment (now-
 *   bounded), quiet-shifted. Dedupe `task-24h-<taskId>-<dueAtISO>` (the
 *   dueAt is part of the key: re-dating re-arms; the same date never
 *   double-fires).
 * - at-due: tasks due within [now-30m, now+15m] — the due moment is here.
 *   Dedupe `task-atdue-<taskId>-<dueAtISO>`.
 * - due-soon digest: per assignee, every open task due within 24h
 *   aggregated into ONE message (decision #428: "daily due-soon digest for
 *   due-date noise"), dedupe `digest-<userId>-<IST day>`, releaseAt = the
 *   digest moment (today ${QUIET_END+0.5h} IST; "now" once that has
 *   passed today).
 *
 * Release: claim due queue rows (the atomic claim makes the per-reminder
 * workflow and this backstop mutually safe), re-check targeting at release
 * time (consent may have changed since scheduling), and re-queue rows that
 * land inside quiet hours at delivery time. Every skip carries a reason —
 * the sweep result surfaces them, never silent.
 */

const HOUR_MS = 3_600_000;
const SCAN_TOLERANCE_MS = 30 * 60_000; // 2 ticks at the 15-min cadence
const AT_DUE_EARLY_MS = 15 * 60_000;
/** The digest lands shortly after quiet hours end (08:30 IST). */
const DIGEST_MINUTE_AFTER_QUIET_END = 30;
export const MAX_DELIVERY_ATTEMPTS = 3;

export interface WhatsAppSweepScheduleOutcome {
  kind: "due_sweep_24h" | "due_sweep_at_due" | "due_digest" | "reminder";
  dedupeKey: string;
  releaseAtISO: string;
  created: boolean;
}

export interface WhatsAppSweepReleasedOutcome {
  dedupeKey: string;
  kind: string;
  outcome: WhatsAppSendOutcome;
}

export interface WhatsAppSweepResult {
  scannedWorkspaces: number;
  scheduled: WhatsAppSweepScheduleOutcome[];
  released: WhatsAppSweepReleasedOutcome[];
  skippedWorkspaces: { workspaceId: string; reason: string }[];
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
  const rows = await ProjectTaskModel.findAll({
    where: {
      workspaceId: workspaceModelId,
      deletedAt: null,
      userId: { [Op.not]: null },
      status: { [Op.ne]: "done" },
      dueAt: {
        [Op.not]: null,
        [Op.lte]: new Date(now.getTime() + 24 * HOUR_MS),
      },
    },
  });
  return rows
    .filter((row) => row.dueAt !== null && row.userId !== null)
    .map((row) => ({
      taskModelId: row.id,
      userIdModelId: row.userId as number,
      text: row.text,
      dueAt: row.dueAt as Date,
    }))
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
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
  };

  let connections = await WhatsAppConnectionResource.listAllLive();
  if (workspaceModelIds) {
    const allowed = new Set(workspaceModelIds);
    connections = connections.filter((connection) =>
      allowed.has(connection.workspaceId)
    );
  }
  for (const connection of connections) {
    const workspaces = await WorkspaceResource.fetchByModelIds([
      connection.workspaceId,
    ]);
    const workspace = workspaces[0];
    if (!workspace) {
      result.skippedWorkspaces.push({
        workspaceId: String(connection.workspaceId),
        reason: "workspace_missing",
      });
      continue;
    }
    const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);
    const featureEnabled = await hasFeatureFlag(auth, "whatsapp_integration");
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

    // 24h-before + at-due windows, per task.
    for (const task of tasks) {
      const reminderMoment = task.dueAt.getTime() - 24 * HOUR_MS;
      if (
        task.dueAt.getTime() > now.getTime() &&
        reminderMoment >= now.getTime() - SCAN_TOLERANCE_MS &&
        reminderMoment <= now.getTime() + SCAN_TOLERANCE_MS
      ) {
        await scheduleRow(auth, workspace.id, {
          kind: "due_sweep_24h",
          dedupeKey: `task-24h-${task.taskModelId}-${task.dueAt.toISOString()}`,
          releaseCandidate: new Date(Math.max(reminderMoment, now.getTime())),
          result,
          payload: {
            userIdModelId: task.userIdModelId,
            templateName: "task_due_soon",
            bodyParams: [
              task.text,
              formatDueDateForTemplate(
                task.dueAt,
                WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT
              ),
            ],
          },
        });
      }

      const atDueWindowStart = now.getTime() - SCAN_TOLERANCE_MS;
      const atDueWindowEnd = now.getTime() + AT_DUE_EARLY_MS;
      if (
        task.dueAt.getTime() >= atDueWindowStart &&
        task.dueAt.getTime() <= atDueWindowEnd
      ) {
        await scheduleRow(auth, workspace.id, {
          kind: "due_sweep_at_due",
          dedupeKey: `task-atdue-${task.taskModelId}-${task.dueAt.toISOString()}`,
          releaseCandidate: new Date(
            Math.max(task.dueAt.getTime(), now.getTime())
          ),
          result,
          payload: {
            userIdModelId: task.userIdModelId,
            templateName: "task_due_soon",
            bodyParams: [
              task.text,
              formatDueDateForTemplate(
                task.dueAt,
                WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT
              ),
            ],
          },
        });
      }
    }

    // The due-soon digest, per assignee (due within the next 24h).
    const dueSoonByUser = new Map<number, SweepTask[]>();
    for (const task of tasks) {
      if (task.dueAt.getTime() >= now.getTime()) {
        const bucket = dueSoonByUser.get(task.userIdModelId) ?? [];
        bucket.push(task);
        dueSoonByUser.set(task.userIdModelId, bucket);
      }
    }
    for (const [userIdModelId, userTasks] of dueSoonByUser) {
      // Targeting pre-check at SCHEDULE time: a muted/STOP-ed/pending
      // assignee gets no digest row at all (their reason is surfaced once
      // per sweep, not per day forever).
      const targeting = await resolveSendableBindingForUser(
        workspace.id,
        userIdModelId
      );
      if (targeting.isErr()) {
        result.skippedWorkspaces.push({
          workspaceId: `${workspace.sId}:${userIdModelId}`,
          reason: `digest:${targeting.error.skipReason}`,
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
      await scheduleRow(auth, workspace.id, {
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
  auth: Authenticator,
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
    await WhatsAppNotificationResource.enqueueForWorkspaceModelId({
      workspaceModelId,
      kind,
      dedupeKey,
      releaseAt,
      payload,
    });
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
 * service (targeting re-checked at release time — consent may have changed
 * since scheduling).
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
 * Deliver ONE claimed row. Shared by the sweep's release loop and the
 * per-reminder workflow (the atomic claim makes them mutually safe).
 */
export async function deliverWhatsAppNotificationRow(
  row: WhatsAppNotificationResource
): Promise<WhatsAppSendOutcome> {
  // Quiet re-check at delivery: a row whose releaseAt passed while the
  // system was quiet (downtime over 21:00) re-queues to the next 08:00.
  if (isWithinWhatsAppQuietHours(new Date())) {
    const releaseAt = shiftForWhatsAppQuietHours(new Date());
    await row.requeue(releaseAt);
    return { outcome: "skipped", reason: "quiet_hours" as WhatsAppSkipReason };
  }

  const workspaces = await WorkspaceResource.fetchByModelIds([row.workspaceId]);
  const workspace = workspaces[0];
  if (!workspace) {
    await row.markSkipped("workspace_missing");
    return { outcome: "skipped", reason: "no_connection" };
  }
  const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);

  const userIdModelId = row.payloadRecord.userIdModelId;
  const templateName = row.payloadString("templateName");
  const bodyParams = Array.isArray(row.payloadRecord.bodyParams)
    ? (row.payloadRecord.bodyParams as unknown[]).filter(
        (value): value is string => typeof value === "string"
      )
    : null;
  if (
    typeof userIdModelId !== "number" ||
    templateName === null ||
    bodyParams === null ||
    bodyParams.length === 0
  ) {
    await row.markSkipped("corrupt_payload");
    return {
      outcome: "skipped",
      reason: "no_binding",
      detail: "corrupt_payload",
    };
  }

  const outcome = await sendWhatsAppTemplateToUserNow({
    auth,
    userIdModelId,
    kind: row.kind,
    templateName: templateName as Parameters<
      typeof sendWhatsAppTemplateToUserNow
    >[0]["templateName"],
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
