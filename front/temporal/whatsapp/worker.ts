import { getTemporalWorkerConnection } from "@app/lib/temporal";
import { ActivityInboundLogInterceptor } from "@app/lib/temporal_monitoring";
import logger from "@app/logger/logger";
import { getWorkflowConfig } from "@app/temporal/bundle_helper";
import * as activities from "@app/temporal/whatsapp/activities";
import {
  deliverWhatsAppTurnActivity,
  markWhatsAppInboundReadActivity,
  postWhatsAppInboundActivity,
  readWhatsAppConversationTurnStateActivity,
  readWhatsAppTurnOutcomeActivity,
  revokeWhatsAppConsentForTranscribedStopActivity,
  sendWhatsAppReopenerActivity,
  storeWhatsAppInboundMediaActivity,
} from "@app/temporal/whatsapp/chat_activities";
import { ensureWhatsAppSweepSchedule } from "@app/temporal/whatsapp/client";
import type { Context } from "@temporalio/activity";
import { Worker } from "@temporalio/worker";

import { QUEUE_NAME } from "./config";

// The two-way chat turn's activities (ticket #462), listed by name: that
// module also exports the turn's error class and a constant, which are not
// activities and must not reach the worker.
const CHAT_TURN_ACTIVITIES = {
  markWhatsAppInboundReadActivity,
  storeWhatsAppInboundMediaActivity,
  revokeWhatsAppConsentForTranscribedStopActivity,
  readWhatsAppConversationTurnStateActivity,
  postWhatsAppInboundActivity,
  readWhatsAppTurnOutcomeActivity,
  deliverWhatsAppTurnActivity,
  sendWhatsAppReopenerActivity,
};

// Must match the deployment's terminationGracePeriodSeconds minus 10s buffer.
const SHUTDOWN_GRACE_TIME_MS = 70 * 1_000;

export async function runWhatsAppWorker() {
  const { connection, namespace } = await getTemporalWorkerConnection();

  const worker = await Worker.create({
    ...getWorkflowConfig({
      workerName: "whatsapp",
      getWorkflowsPath: () => require.resolve("./workflows"),
    }),
    activities: { ...activities, ...CHAT_TURN_ACTIVITIES },
    taskQueue: QUEUE_NAME,
    connection,
    namespace,
    shutdownGraceTime: SHUTDOWN_GRACE_TIME_MS,
    interceptors: {
      activityInbound: [
        (ctx: Context) => {
          return new ActivityInboundLogInterceptor(ctx, logger);
        },
      ],
    },
  });

  // Arm the global due-date sweep (the sandbox-reaper pattern): deploying
  // the worker arms the schedule; re-boots are idempotent
  // (ScheduleAlreadyRunning).
  await ensureWhatsAppSweepSchedule();

  await worker.run();
}
