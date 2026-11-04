import logger from "@app/logger/logger";

import type { InjectedSinks } from "@temporalio/worker";
import type { Sinks } from "@temporalio/workflow";

/**
 * Sink interface for agent loop instrumentation.
 *
 * Fire-and-forget sinks that don't record in workflow history, don't consume activity slots,
 * and run on the same worker with callDuringReplay: false.
 *
 * All arguments must be primitives (structured clone constraint).
 */
export interface AgentLoopInstrumentationSinks extends Sinks {
  metrics: {
    logPhaseStart(
      workspaceId: string,
      agentMessageId: string,
      conversationId: string,
      startStep: number
    ): void;

    logStepCompletion(
      agentMessageId: string,
      conversationId: string,
      step: number,
      stepStartTime: number
    ): void;

    logPhaseCompletion(
      workspaceId: string,
      agentMessageId: string,
      conversationId: string,
      initialStartTime: number | undefined,
      stepsCompleted: number,
      syncStartTime: number
    ): void;
  };
}

export const instrumentationSinks: InjectedSinks<AgentLoopInstrumentationSinks> =
  {
    metrics: {
      logPhaseStart: {
        fn(
          _info,
          workspaceId: string,
          agentMessageId: string,
          conversationId: string,
          startStep: number
        ) {
          logger.info(
            { workspaceId, agentMessageId, conversationId, startStep },
            "Agent loop phase execution started"
          );
        },
      },
      logStepCompletion: {
        // Metrics-only sink: with StatsD gone this no-ops, but the sink
        // stays so the workflow -> sink call interface is unchanged.
        fn(
          _info,
          _agentMessageId: string,
          _conversationId: string,
          _step: number,
          _stepStartTime: number
        ) {},
      },
      logPhaseCompletion: {
        fn(
          _info,
          workspaceId: string,
          agentMessageId: string,
          conversationId: string,
          initialStartTime: number | undefined,
          stepsCompleted: number,
          syncStartTime: number
        ) {
          const now = Date.now();
          const phaseDurationMs = now - syncStartTime;
          const totalDurationMs = initialStartTime
            ? now - initialStartTime
            : phaseDurationMs;

          logger.info(
            {
              workspaceId,
              agentMessageId,
              conversationId,
              phaseDurationMs,
              totalDurationMs,
              stepsCompleted,
            },
            "Agent loop execution completed"
          );
        },
      },
    },
  };
