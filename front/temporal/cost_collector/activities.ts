import { collectCosts } from "@app/lib/api/costs/collector";
import { getCostCollectorDependencies } from "@app/lib/api/costs/collector_dependencies";
import type { CostCollectionTriggerType } from "@app/types/cost";

/**
 * One Cost & Architecture collection (spec #505). It records source failures
 * itself and only throws when the run cannot be written down at all, which is
 * the case Temporal's retry is for.
 */
export async function collectCostsActivity({
  trigger,
}: {
  trigger: CostCollectionTriggerType;
}) {
  return collectCosts({
    trigger,
    dependencies: getCostCollectorDependencies(),
  });
}
