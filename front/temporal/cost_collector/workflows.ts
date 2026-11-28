import type * as activities from "@app/temporal/cost_collector/activities";
import type { CostCollectionTriggerType } from "@app/types/cost";
import { proxyActivities } from "@temporalio/workflow";

// A routine collection takes well under a minute; the first run backfills 62
// days of Cost Explorer data and reads a few more pages.
const { collectCostsActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "20 minutes",
  retry: {
    initialInterval: "30 seconds",
    maximumInterval: "5 minutes",
    maximumAttempts: 3,
  },
});

export async function costCollectorWorkflow({
  trigger,
}: {
  trigger: CostCollectionTriggerType;
}): Promise<void> {
  await collectCostsActivity({ trigger });
}
