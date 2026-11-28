import { getTemporalClientForFrontNamespace } from "@app/lib/temporal";
import logger from "@app/logger/logger";
import { QUEUE_NAME } from "@app/temporal/cost_collector/config";
import { costCollectorWorkflow } from "@app/temporal/cost_collector/workflows";
import type { CostCollectionTriggerType } from "@app/types/cost";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import {
  ScheduleNotFoundError,
  ScheduleOverlapPolicy,
  WorkflowExecutionAlreadyStartedError,
  WorkflowIdReusePolicy,
} from "@temporalio/client";

/**
 * Temporal entry points of the Cost & Architecture collector (spec #505): the
 * daily schedule the worker arms at boot, and the on-demand run behind the
 * dashboard's "Run now".
 */

export const COST_COLLECTOR_SCHEDULE_ID = "cost-collector-schedule";

// One workflow id for every on-demand run, with ALLOW_DUPLICATE reuse
// (the SDK default, stated for intent): Temporal refuses a start only while
// an execution with this id is open, so "Run now" can never stack
// collections — but it can run again once the previous one has finished.
// REJECT_DUPLICATE would also refuse every restart after the first, for as
// long as the closed execution survives namespace retention.
const COST_COLLECTOR_WORKFLOW_ID = "cost-collector-workflow";

// Daily at 06:15 UTC (11:45 IST), after Cost Explorer's overnight update, so the
// operator sees the previous day's spend at the start of their working day.
const COST_COLLECTOR_CRON_EXPRESSIONS: string[] = ["15 6 * * *"];

const SCHEDULED_TRIGGER: [{ trigger: CostCollectionTriggerType }] = [
  { trigger: "schedule" },
];

function scheduleOptions() {
  return {
    action: {
      type: "startWorkflow" as const,
      workflowType: costCollectorWorkflow,
      args: SCHEDULED_TRIGGER,
      taskQueue: QUEUE_NAME,
    },
    scheduleId: COST_COLLECTOR_SCHEDULE_ID,
    policies: { overlap: ScheduleOverlapPolicy.SKIP },
    spec: { cronExpressions: COST_COLLECTOR_CRON_EXPRESSIONS, timezone: "UTC" },
  };
}

/**
 * Make sure the daily schedule exists and matches this build. An existing
 * schedule is updated first, so changing the schedule time takes effect on the
 * next deploy without anyone deleting the schedule by hand.
 */
export async function launchCostCollectorSchedule(): Promise<
  Result<undefined, Error>
> {
  const client = await getTemporalClientForFrontNamespace();

  try {
    await client.schedule
      .getHandle(COST_COLLECTOR_SCHEDULE_ID)
      .update((previous) => ({
        ...scheduleOptions(),
        state: previous.state,
      }));
    return new Ok(undefined);
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) {
      logger.error(
        { err: normalizeError(err) },
        "Failed to update the cost collector schedule."
      );
      return new Err(normalizeError(err));
    }
  }

  try {
    await client.schedule.create(scheduleOptions());
    return new Ok(undefined);
  } catch (err) {
    logger.error(
      { err: normalizeError(err) },
      "Failed to create the cost collector schedule."
    );
    return new Err(normalizeError(err));
  }
}

export type CostCollectorLaunchErrorType = "already_running" | "launch_failed";

export class CostCollectorLaunchError extends Error {
  constructor(
    readonly type: CostCollectorLaunchErrorType,
    options?: { cause: unknown }
  ) {
    super(
      type === "already_running"
        ? "A cost collection is already running"
        : "The cost collection could not be started",
      options
    );
    this.name = "CostCollectorLaunchError";
  }
}

/**
 * Start a collection now. Returns as soon as the workflow is accepted; the run
 * itself reports its outcome on the dashboard.
 */
export async function launchCostCollectorWorkflow(): Promise<
  Result<undefined, CostCollectorLaunchError>
> {
  const client = await getTemporalClientForFrontNamespace();

  try {
    await client.workflow.start(costCollectorWorkflow, {
      args: [{ trigger: "manual" }],
      taskQueue: QUEUE_NAME,
      workflowId: COST_COLLECTOR_WORKFLOW_ID,
      workflowIdReusePolicy:
        WorkflowIdReusePolicy.WORKFLOW_ID_REUSE_POLICY_ALLOW_DUPLICATE,
    });
    return new Ok(undefined);
  } catch (err) {
    if (err instanceof WorkflowExecutionAlreadyStartedError) {
      return new Err(new CostCollectorLaunchError("already_running"));
    }
    logger.error(
      { err: normalizeError(err) },
      "Failed to start a cost collection."
    );
    return new Err(
      new CostCollectorLaunchError("launch_failed", {
        cause: normalizeError(err),
      })
    );
  }
}
