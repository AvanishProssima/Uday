import { QUEUE_NAME } from "@connectors/connectors/uday_project/temporal/config";
import {
  udayProjectFullSyncWorkflow,
  udayProjectFullSyncWorkflowId,
  udayProjectIncrementalSyncWorkflow,
  udayProjectIncrementalSyncWorkflowId,
} from "@connectors/connectors/uday_project/temporal/workflows";
import { dataSourceConfigFromConnector } from "@connectors/lib/api/data_source_config";
import { getTemporalClient, terminateWorkflow } from "@connectors/lib/temporal";
import logger from "@connectors/logger/logger";
import { ConnectorResource } from "@connectors/resources/connector_resource";
import type { ModelId } from "@connectors/types";
import { normalizeError } from "@connectors/types";
import type { WorkflowHandle } from "@temporalio/client";
import { WorkflowNotFoundError } from "@temporalio/common";
import type { Result } from "@uday-tt/client";
import { Err, Ok } from "@uday-tt/client";

export async function launchUdayProjectFullSyncWorkflow(
  connectorId: ModelId
): Promise<Result<string, Error>> {
  const connector = await ConnectorResource.fetchById(connectorId);
  if (!connector) {
    return new Err(new Error(`Connector ${connectorId} not found`));
  }
  const client = await getTemporalClient();
  const dataSourceConfig = dataSourceConfigFromConnector(connector);
  const workflowId = udayProjectFullSyncWorkflowId(connectorId);

  try {
    await client.workflow.start(udayProjectFullSyncWorkflow, {
      args: [{ connectorId }],
      taskQueue: QUEUE_NAME,
      workflowId,
      searchAttributes: {
        connectorId: [connectorId],
      },
      memo: {
        connectorId,
      },
    });
    logger.info(
      {
        workspaceId: dataSourceConfig.workspaceId,
        workflowId,
      },
      `Started uday_project full sync workflow.`
    );
    return new Ok(workflowId);
  } catch (e) {
    logger.error(
      {
        workspaceId: dataSourceConfig.workspaceId,
        workflowId,
        error: e,
      },
      `Failed starting uday_project full sync workflow.`
    );
    return new Err(normalizeError(e));
  }
}

export async function launchUdayProjectIncrementalSyncWorkflow(
  connectorId: ModelId
): Promise<Result<string, Error>> {
  const connector = await ConnectorResource.fetchById(connectorId);
  if (!connector) {
    return new Err(new Error(`Connector ${connectorId} not found`));
  }
  const client = await getTemporalClient();
  const dataSourceConfig = dataSourceConfigFromConnector(connector);
  const workflowId = udayProjectIncrementalSyncWorkflowId(connectorId);

  // minuteOffset ensures jobs are distributed across the 10-minute intervals based on connector ID
  // Run incremental sync every 10 minutes
  const minuteOffset = connector.id % 10;
  const cronSchedule = `${minuteOffset},${minuteOffset + 10},${minuteOffset + 20},${minuteOffset + 30},${minuteOffset + 40},${minuteOffset + 50} * * * *`;

  try {
    // Check if workflow already exists
    const workflowAlreadyRunning = await (async () => {
      try {
        const wfHandle: WorkflowHandle<
          typeof udayProjectIncrementalSyncWorkflow
        > = client.workflow.getHandle(workflowId);
        const description = await wfHandle.describe();
        return description.status.name === "RUNNING";
      } catch (_err) {
        return false;
      }
    })();

    // Use start with cron schedule for periodic incremental syncs
    // If workflow already exists, terminate it first to update the schedule
    if (workflowAlreadyRunning) {
      await terminateWorkflow(workflowId);
    }

    await client.workflow.start(udayProjectIncrementalSyncWorkflow, {
      args: [{ connectorId }],
      taskQueue: QUEUE_NAME,
      workflowId,
      searchAttributes: {
        connectorId: [connectorId],
      },
      memo: {
        connectorId,
      },
      // Every 30 minutes, with minute offset based on connector ID
      cronSchedule,
    });
    logger.info(
      {
        workspaceId: dataSourceConfig.workspaceId,
        workflowId,
        cronSchedule,
      },
      `Started uday_project incremental sync workflow with cron schedule.`
    );
    return new Ok(workflowId);
  } catch (e) {
    logger.error(
      {
        workspaceId: dataSourceConfig.workspaceId,
        workflowId,
        error: e,
      },
      `Failed starting uday_project incremental sync workflow.`
    );
    return new Err(normalizeError(e));
  }
}

export async function stopUdayProjectSyncWorkflow({
  connectorId,
  stopReason,
}: {
  connectorId: ModelId;
  stopReason: string;
}): Promise<Result<undefined, Error>> {
  const client = await getTemporalClient();
  const connector = await ConnectorResource.fetchById(connectorId);
  if (!connector) {
    return new Err(new Error(`Connector ${connectorId} not found`));
  }

  const fullSyncWorkflowId = udayProjectFullSyncWorkflowId(connectorId);
  const incrementalSyncWorkflowId =
    udayProjectIncrementalSyncWorkflowId(connectorId);

  try {
    // Terminate full sync workflow if running
    try {
      const fullSyncHandle: WorkflowHandle<typeof udayProjectFullSyncWorkflow> =
        client.workflow.getHandle(fullSyncWorkflowId);
      await fullSyncHandle.terminate(stopReason);
    } catch (e) {
      if (!(e instanceof WorkflowNotFoundError)) {
        throw e;
      }
    }

    // Terminate incremental sync workflow if running
    try {
      const incrementalSyncHandle: WorkflowHandle<
        typeof udayProjectIncrementalSyncWorkflow
      > = client.workflow.getHandle(incrementalSyncWorkflowId);
      await incrementalSyncHandle.terminate(stopReason);
    } catch (e) {
      if (!(e instanceof WorkflowNotFoundError)) {
        throw e;
      }
    }

    return new Ok(undefined);
  } catch (e) {
    logger.error(
      {
        connectorId,
        error: e,
      },
      "Failed to stop uday_project workflows."
    );
    return new Err(normalizeError(e));
  }
}
