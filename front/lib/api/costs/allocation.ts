import type {
  EcsServiceSnapshot,
  EcsTaskDefinitionSnapshot,
} from "@app/lib/api/costs/sources/aws_ecs";
import {
  TOPOLOGY_NODES,
  type TopologyCostRule,
  type TopologyNode,
} from "@app/lib/api/costs/topology";

/**
 * Which architecture node each piece of AWS spend belongs to (spec #505).
 * Pure.
 *
 * Most spend is matched directly: a usage type (or a service) is claimed by a
 * node's cost rules, and the node's amount is then measured. Two cases cannot
 * be measured and are apportioned instead, always flagged as an estimate:
 *
 * - **Fargate** bills one pool for every ECS service. It is split by a stated
 *   model: each service's share is its desired task count times its task
 *   definition's size, priced at the unit rates Cost Explorer reports.
 * - A usage type **claimed by several nodes** (two databases of one size share
 *   a line) is split evenly between them.
 *
 * Spend no rule claims is returned as unmapped, never dropped, so the sum of
 * node amounts plus unmapped spend always equals the input.
 */

/** One aggregated Cost Explorer line: a service's usage type over a period. */
export type UsageLine = {
  service: string;
  usageType: string;
  usageQuantity: number;
  usageMicroUsd: number;
};

export type AllocatedNodeCost = {
  usageMicroUsd: number;
  isEstimated: boolean;
};

export type FargateAllocation = {
  /** The whole Fargate pool over the period. */
  poolMicroUsd: number;
  /** How many services received a share. */
  allocatedServiceCount: number;
};

export type AllocationResult = {
  nodeIdToCost: Record<string, AllocatedNodeCost>;
  unmapped: UsageLine[];
  fargate: FargateAllocation | null;
};

// `APS2-NatGateway-Hours`, `USE1-BoxUsage:t4g.medium`: a region code and a dash.
const REGION_PREFIX = /^[A-Z]{2,4}\d{1,3}-/;

/** `APS2-NatGateway-Hours` → `NatGateway-Hours`; unchanged without a region prefix. */
export function usageTypeWithoutRegion(usageType: string): string {
  return usageType.replace(REGION_PREFIX, "");
}

function ruleMatches(rule: TopologyCostRule, line: UsageLine): boolean {
  if ("usageTypeStartsWith" in rule) {
    return usageTypeWithoutRegion(line.usageType).startsWith(
      rule.usageTypeStartsWith
    );
  }
  if ("usageTypeIncludes" in rule) {
    return usageTypeWithoutRegion(line.usageType).includes(
      rule.usageTypeIncludes
    );
  }
  return line.service.includes(rule.serviceIncludes);
}

/** The nodes whose cost rules claim `line`, in declaration order. */
export function findClaimingNodes(line: UsageLine): TopologyNode[] {
  return TOPOLOGY_NODES.filter((node) =>
    node.costRules.some((rule) => ruleMatches(rule, line))
  );
}

type FargateRateKind = "vcpuX86" | "gbX86" | "vcpuArm" | "gbArm";

function fargateRateKindOf(usageType: string): FargateRateKind | null {
  if (!usageType.startsWith("Fargate")) {
    return null;
  }
  const isArm = usageType.includes("ARM");
  if (usageType.includes("vCPU")) {
    return isArm ? "vcpuArm" : "vcpuX86";
  }
  return isArm ? "gbArm" : "gbX86";
}

const FARGATE_RATE_KINDS: readonly FargateRateKind[] = [
  "vcpuX86",
  "gbX86",
  "vcpuArm",
  "gbArm",
];

function zeroRates(): Record<FargateRateKind, number> {
  return { vcpuX86: 0, gbX86: 0, vcpuArm: 0, gbArm: 0 };
}

/** Micro-USD per unit-hour for each Fargate rate, from the pool's own lines. */
function fargateRates(
  fargateLines: readonly UsageLine[]
): Record<FargateRateKind, number> {
  const costByKind = zeroRates();
  const quantityByKind = zeroRates();
  for (const line of fargateLines) {
    const kind = fargateRateKindOf(usageTypeWithoutRegion(line.usageType));
    if (kind !== null) {
      costByKind[kind] += line.usageMicroUsd;
      quantityByKind[kind] += line.usageQuantity;
    }
  }
  const rates = zeroRates();
  for (const kind of FARGATE_RATE_KINDS) {
    rates[kind] =
      quantityByKind[kind] > 0 ? costByKind[kind] / quantityByKind[kind] : 0;
  }
  return rates;
}

/**
 * Each live service's share of the Fargate pool, by weight: desired tasks ×
 * (vCPU × vCPU rate + GB × GB rate) at its task definition's size and
 * architecture. Services not running get no share.
 */
export function computeFargateWeights({
  services,
  taskDefinitions,
  rates,
}: {
  services: readonly EcsServiceSnapshot[];
  taskDefinitions: readonly EcsTaskDefinitionSnapshot[];
  rates: Record<FargateRateKind, number>;
}): Map<string, number> {
  const definitionByArn = new Map(
    taskDefinitions.map((definition) => [definition.taskDefinition, definition])
  );
  const weights = new Map<string, number>();
  for (const service of services) {
    if (service.desiredCount <= 0) {
      continue;
    }
    const definition = definitionByArn.get(service.taskDefinition);
    if (definition === undefined) {
      continue;
    }
    const isArm = definition.cpuArchitecture === "ARM64";
    const vcpuRate = isArm ? rates.vcpuArm : rates.vcpuX86;
    const gbRate = isArm ? rates.gbArm : rates.gbX86;
    const vcpu = definition.cpuUnits / 1024;
    const gb = definition.memoryMb / 1024;
    weights.set(
      service.serviceName,
      service.desiredCount * (vcpu * vcpuRate + gb * gbRate)
    );
  }
  return weights;
}

/** Split `total` by weights so the rounded shares add up to exactly `total`. */
export function splitByWeight(
  total: number,
  weights: ReadonlyMap<string, number>
): Map<string, number> {
  const totalWeight = [...weights.values()].reduce(
    (sum, weight) => sum + weight,
    0
  );
  const shares = new Map<string, number>();
  if (totalWeight <= 0) {
    return shares;
  }
  for (const [key, weight] of weights) {
    shares.set(key, Math.round((total * weight) / totalWeight));
  }
  // Rounding drift: put the difference on the largest share.
  const largestKey = [...weights.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const allocated = [...shares.values()].reduce((sum, share) => sum + share, 0);
  shares.set(largestKey, (shares.get(largestKey) ?? 0) + (total - allocated));
  return shares;
}

/** Split `total` evenly among `count` parts, summing back to exactly `total`. */
export function splitEvenly(total: number, count: number): number[] {
  if (count <= 0) {
    return [];
  }
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, index) =>
    index === 0 ? base + (total - base * count) : base
  );
}

/** The topology node that stands for a live ECS service, by name suffix. */
export function findNodeForEcsService(
  serviceName: string
): TopologyNode | null {
  return (
    TOPOLOGY_NODES.find(
      (node) =>
        node.ecsService !== null && serviceName.endsWith(`-${node.ecsService}`)
    ) ?? null
  );
}

/** All topology nodes that stand for an ECS service. */
export function listEcsTopologyNodes(): TopologyNode[] {
  return TOPOLOGY_NODES.filter((node) => node.ecsService !== null);
}

function isFargateLine(line: UsageLine): boolean {
  return fargateRateKindOf(usageTypeWithoutRegion(line.usageType)) !== null;
}

export function allocateUsageToNodes({
  lines,
  services,
  taskDefinitions,
}: {
  /** The current account's usage lines over the period. */
  lines: readonly UsageLine[];
  services: readonly EcsServiceSnapshot[];
  taskDefinitions: readonly EcsTaskDefinitionSnapshot[];
}): AllocationResult {
  const measuredById = new Map<string, number>();
  const estimatedById = new Map<string, number>();
  const add = (
    map: Map<string, number>,
    nodeId: string,
    amount: number
  ): void => {
    map.set(nodeId, (map.get(nodeId) ?? 0) + amount);
  };

  // 1. The Fargate pool, split across services by the model. Without a live
  //    inventory there is nothing to split by, and the pool stays unmapped.
  const fargateLines = lines.filter(isFargateLine);
  const poolMicroUsd = fargateLines.reduce(
    (sum, line) => sum + line.usageMicroUsd,
    0
  );
  const rates = fargateRates(fargateLines);
  const weights = computeFargateWeights({ services, taskDefinitions, rates });
  const shares = splitByWeight(poolMicroUsd, weights);
  const unmapped: UsageLine[] = [];
  let fargate: FargateAllocation | null = null;
  if (fargateLines.length > 0) {
    fargate = { poolMicroUsd, allocatedServiceCount: shares.size };
    if (shares.size === 0) {
      unmapped.push(...fargateLines);
    } else {
      for (const [serviceName, shareMicroUsd] of shares) {
        const node = findNodeForEcsService(serviceName);
        if (node !== null) {
          add(estimatedById, node.id, shareMicroUsd);
        } else {
          // A live service the topology does not declare (drift): its share
          // is spend no node accounts for. Keep it in unmapped so the
          // reconciliation — nodes + unmapped = measured — holds and the
          // drift is visible in dollars, not dropped.
          unmapped.push({
            service: fargateLines[0].service,
            usageType: `Fargate: unmapped service ${serviceName}`,
            usageQuantity: 0,
            usageMicroUsd: shareMicroUsd,
          });
        }
      }
    }
  }

  // 2. Everything else, matched to nodes by rule.
  for (const line of lines) {
    if (isFargateLine(line)) {
      continue;
    }
    const claiming = findClaimingNodes(line);
    if (claiming.length === 0) {
      unmapped.push(line);
    } else if (claiming.length === 1) {
      add(measuredById, claiming[0].id, line.usageMicroUsd);
    } else {
      const parts = splitEvenly(line.usageMicroUsd, claiming.length);
      claiming.forEach((node, index) =>
        add(estimatedById, node.id, parts[index])
      );
    }
  }

  const nodeIdToCost: Record<string, AllocatedNodeCost> = {};
  // A node with both measured and estimated amounts (an ECS service with its
  // own non-Fargate line) is reported as estimated, the weaker claim.
  for (const [nodeId, usageMicroUsd] of estimatedById) {
    nodeIdToCost[nodeId] = { usageMicroUsd, isEstimated: true };
  }
  for (const [nodeId, usageMicroUsd] of measuredById) {
    const estimated = nodeIdToCost[nodeId];
    nodeIdToCost[nodeId] =
      estimated === undefined
        ? { usageMicroUsd, isEstimated: false }
        : {
            usageMicroUsd: estimated.usageMicroUsd + usageMicroUsd,
            isEstimated: true,
          };
  }

  return { nodeIdToCost, unmapped, fargate };
}
