import type * as activities from "@connectors/connectors/uday_project/temporal/activities";
import type { ModelId } from "@connectors/types";
import { proxyActivities } from "@temporalio/workflow";

const {
  udayProjectConversationsFullSyncActivity,
  udayProjectConversationsIncrementalSyncActivity,
  udayProjectMountFilesFullSyncActivity,
  udayProjectMountFilesIncrementalSyncActivity,
  udayProjectSyncMetadataActivity,
  udayProjectMarkSyncedActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "60 minutes",
});

/**
 * Generate workflow IDs for uday_project workflows
 */
export function udayProjectFullSyncWorkflowId(connectorId: ModelId): string {
  return `uday-project-full-sync-${connectorId}`;
}

export function udayProjectIncrementalSyncWorkflowId(
  connectorId: ModelId
): string {
  return `uday-project-incremental-sync-${connectorId}`;
}

type UdayProjectSyncActivity = (input: {
  connectorId: ModelId;
}) => Promise<{ skippedDueToWorkspaceApiAccess: boolean }>;

async function udayProjectSyncActivitiesCompleted(
  connectorId: ModelId,
  activities: ReadonlyArray<UdayProjectSyncActivity>
): Promise<boolean> {
  for (const activity of activities) {
    if ((await activity({ connectorId })).skippedDueToWorkspaceApiAccess) {
      return false;
    }
  }
  return true;
}

/**
 * Full sync workflow for uday_project connector.
 * Syncs all conversations for a project from scratch.
 */
export async function udayProjectFullSyncWorkflow({
  connectorId,
}: {
  connectorId: ModelId;
}): Promise<void> {
  if (
    await udayProjectSyncActivitiesCompleted(connectorId, [
      udayProjectConversationsFullSyncActivity,
      udayProjectMountFilesFullSyncActivity,
      udayProjectSyncMetadataActivity,
    ])
  ) {
    await udayProjectMarkSyncedActivity({ connectorId });
  }
}

/**
 * Incremental sync workflow for uday_project connector.
 * Syncs only conversations that have been updated since the last sync.
 */
export async function udayProjectIncrementalSyncWorkflow({
  connectorId,
}: {
  connectorId: ModelId;
}): Promise<void> {
  if (
    await udayProjectSyncActivitiesCompleted(connectorId, [
      udayProjectConversationsIncrementalSyncActivity,
      udayProjectMountFilesIncrementalSyncActivity,
      udayProjectSyncMetadataActivity,
    ])
  ) {
    await udayProjectMarkSyncedActivity({ connectorId });
  }
}
