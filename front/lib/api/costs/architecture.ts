import { isDetailRow } from "@app/lib/api/costs/aggregation";
import {
  allocateUsageToNodes,
  findNodeForEcsService,
  type UsageLine,
} from "@app/lib/api/costs/allocation";
import type { AlarmSnapshot } from "@app/lib/api/costs/sources/aws_alarms";
import type {
  EcsServiceSnapshot,
  EcsTaskDefinitionSnapshot,
} from "@app/lib/api/costs/sources/aws_ecs";
import {
  TOPOLOGY_NODES,
  TOPOLOGY_UNDRAWN_DEPENDENCIES,
  TOPOLOGY_ZONES,
  type TopologyNode,
  toArchitectureEdges,
} from "@app/lib/api/costs/topology";
import type {
  CostArchitecture,
  CostArchitectureNode,
  CostArchitectureState,
} from "@app/lib/api/costs/types";
import type { CostAwsFactRow } from "@app/lib/resources/cost_resource";

/**
 * The architecture map's payload (spec #505): the declared topology enriched
 * with live ECS state, alarm states and each node's spend. Pure — everything it
 * needs is passed in, so the map can be tested without AWS.
 */

/**
 * One line per (service, usage type) for `accountId` over [startDay, endDay]:
 * the input of the cost allocation.
 */
export function buildUsageLines({
  facts,
  accountId,
  startDay,
  endDay,
}: {
  facts: readonly CostAwsFactRow[];
  accountId: string;
  startDay: string;
  endDay: string;
}): UsageLine[] {
  const linesByKey = new Map<string, UsageLine>();
  for (const fact of facts) {
    if (
      !isDetailRow(fact) ||
      fact.linkedAccount !== accountId ||
      fact.day < startDay ||
      fact.day > endDay
    ) {
      continue;
    }
    const key = `${fact.service}|${fact.usageType}`;
    const existing = linesByKey.get(key);
    linesByKey.set(key, {
      service: fact.service,
      usageType: fact.usageType,
      usageMicroUsd: (existing?.usageMicroUsd ?? 0) + fact.amountMicroUsd,
      usageQuantity: (existing?.usageQuantity ?? 0) + (fact.usageQuantity ?? 0),
    });
  }
  return [...linesByKey.values()];
}

function alarmsOf(node: TopologyNode, alarms: readonly AlarmSnapshot[]) {
  if (node.alarmKeys.length === 0) {
    return [];
  }
  return alarms.filter((alarm) =>
    node.alarmKeys.some((key) => alarm.alarmName.includes(key))
  );
}

function ecsNodeState({
  service,
  alarms,
}: {
  service: EcsServiceSnapshot | null;
  alarms: readonly AlarmSnapshot[];
}): { state: CostArchitectureState; detail: string } {
  if (service === null) {
    return { state: "unknown", detail: "Not found in the live inventory" };
  }
  if (service.desiredCount === 0) {
    return { state: "inactive", detail: "Scaled to zero" };
  }
  const alarming = alarms.find((alarm) => alarm.state === "ALARM");
  if (alarming !== undefined) {
    return { state: "critical", detail: `Alarm: ${alarming.alarmName}` };
  }
  if (service.runningCount < service.desiredCount) {
    return {
      state: "critical",
      detail: `${service.runningCount} of ${service.desiredCount} tasks running`,
    };
  }
  if (service.pendingCount > 0) {
    return {
      state: "warning",
      detail: `${service.pendingCount} task(s) starting`,
    };
  }
  return {
    state: "healthy",
    detail: `${service.runningCount} of ${service.desiredCount} tasks running`,
  };
}

function otherNodeState(alarms: readonly AlarmSnapshot[]): {
  state: CostArchitectureState;
  detail: string;
} {
  const alarming = alarms.find((alarm) => alarm.state === "ALARM");
  if (alarming !== undefined) {
    return { state: "critical", detail: `Alarm: ${alarming.alarmName}` };
  }
  if (alarms.length === 0) {
    return { state: "unknown", detail: "No health signal" };
  }
  return { state: "healthy", detail: `${alarms.length} alarm(s) OK` };
}

function consolePathOf(
  node: TopologyNode,
  {
    region,
    service,
  }: { region: string | null; service: EcsServiceSnapshot | null }
): string | null {
  // Without a configured region there are no console links to build.
  if (node.consolePath === null || region === null) {
    return null;
  }
  return node.consolePath
    .split("{region}")
    .join(region)
    .split("{cluster}")
    .join(service?.cluster ?? "")
    .split("{service}")
    .join(service?.serviceName ?? node.ecsService ?? "");
}

function toNode(
  node: TopologyNode,
  context: {
    services: readonly EcsServiceSnapshot[];
    taskDefinitions: readonly EcsTaskDefinitionSnapshot[];
    alarms: readonly AlarmSnapshot[];
    region: string | null;
    usageMicroUsd: number | null;
    isEstimatedCost: boolean;
  }
): CostArchitectureNode {
  const service =
    node.ecsService === null
      ? null
      : (context.services.find((candidate) =>
          candidate.serviceName.endsWith(`-${node.ecsService ?? ""}`)
        ) ?? null);
  const definition =
    service === null
      ? undefined
      : context.taskDefinitions.find(
          (candidate) => candidate.taskDefinition === service.taskDefinition
        );
  const alarms = alarmsOf(node, context.alarms);
  const state =
    node.ecsService === null
      ? otherNodeState(alarms)
      : ecsNodeState({ service, alarms });

  return {
    id: node.id,
    label: node.label,
    sublabel: node.sublabel,
    zone: node.zone,
    column: node.column,
    row: node.row,
    description: node.description,
    ecsService: node.ecsService,
    state: state.state,
    stateDetail: state.detail,
    ecs:
      service === null
        ? null
        : {
            cluster: service.cluster,
            serviceName: service.serviceName,
            desiredCount: service.desiredCount,
            runningCount: service.runningCount,
            pendingCount: service.pendingCount,
            taskDefinition:
              service.taskDefinition.split("/").pop() ?? service.taskDefinition,
            cpuUnits: definition?.cpuUnits ?? 0,
            memoryMb: definition?.memoryMb ?? 0,
            cpuArchitecture: definition?.cpuArchitecture ?? null,
          },
    usageMicroUsd: context.usageMicroUsd,
    isEstimatedCost: context.isEstimatedCost,
    alarms: alarms.map((alarm) => ({
      alarmName: alarm.alarmName,
      state: alarm.state,
    })),
    consolePath: consolePathOf(node, { region: context.region, service }),
  };
}

export function buildArchitecture({
  usageLines,
  services,
  taskDefinitions,
  isInventoryAvailable,
  inventoryAsOfDay,
  alarms,
  alarmsAsOfDay,
  region,
}: {
  usageLines: readonly UsageLine[];
  services: readonly EcsServiceSnapshot[];
  taskDefinitions: readonly EcsTaskDefinitionSnapshot[];
  isInventoryAvailable: boolean;
  inventoryAsOfDay: string | null;
  alarms: readonly AlarmSnapshot[];
  alarmsAsOfDay: string | null;
  /** The platform's AWS region, or null where it is not configured. */
  region: string | null;
}): CostArchitecture {
  const allocation = allocateUsageToNodes({
    lines: usageLines,
    services,
    taskDefinitions,
  });

  const nodes = TOPOLOGY_NODES.map((node) => {
    const allocated = allocation.nodeIdToCost[node.id];
    return toNode(node, {
      services,
      taskDefinitions,
      alarms,
      region,
      usageMicroUsd: allocated?.usageMicroUsd ?? null,
      isEstimatedCost: allocated?.isEstimated ?? false,
    });
  });

  const unmappedServices = isInventoryAvailable
    ? services
        .filter(
          (service) => findNodeForEcsService(service.serviceName) === null
        )
        .map((service) => service.serviceName)
    : [];
  const missingServices = isInventoryAvailable
    ? TOPOLOGY_NODES.filter(
        (node) =>
          node.ecsService !== null &&
          !services.some((service) =>
            service.serviceName.endsWith(`-${node.ecsService ?? ""}`)
          )
      ).map((node) => node.ecsService ?? "")
    : [];
  const unassignedAlarms = isInventoryAvailable
    ? alarms
        .filter(
          (alarm) =>
            !TOPOLOGY_NODES.some((node) =>
              node.alarmKeys.some((key) => alarm.alarmName.includes(key))
            )
        )
        .map((alarm) => ({ alarmName: alarm.alarmName, state: alarm.state }))
    : [];

  const mappedUsageMicroUsd = Object.values(allocation.nodeIdToCost).reduce(
    (sum, cost) => sum + cost.usageMicroUsd,
    0
  );
  const unmappedUsageMicroUsd = allocation.unmapped.reduce(
    (sum, line) => sum + line.usageMicroUsd,
    0
  );

  return {
    nodes,
    edges: toArchitectureEdges(),
    zones: TOPOLOGY_ZONES.map((zone) => ({
      id: zone.id,
      label: zone.label,
      columnStart: zone.columnStart,
      columnEnd: zone.columnEnd,
      rowStart: zone.rowStart,
      rowEnd: zone.rowEnd,
    })),
    region,
    undrawnNote: TOPOLOGY_UNDRAWN_DEPENDENCIES,
    unmappedServices,
    missingServices,
    unmappedSpend: allocation.unmapped
      .map((line) => ({
        service: line.service,
        usageType: line.usageType,
        usageMicroUsd: line.usageMicroUsd,
      }))
      .sort((a, b) => b.usageMicroUsd - a.usageMicroUsd),
    unmappedUsageMicroUsd,
    mappedUsageMicroUsd,
    isInventoryAvailable,
    inventoryAsOfDay,
    unassignedAlarms,
    alarmsAsOfDay,
    fargate: allocation.fargate,
  };
}
