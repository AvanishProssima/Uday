import type { EcsReader } from "@app/lib/api/costs/aws_clients";
import {
  awsSourceError,
  type CostAwsError,
} from "@app/lib/api/costs/aws_errors";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import {
  DescribeServicesCommand,
  DescribeTaskDefinitionCommand,
  ListClustersCommand,
  ListServicesCommand,
  type Service,
  type TaskDefinition,
} from "@aws-sdk/client-ecs";

/**
 * Live ECS state for the Cost & Architecture map (spec #505): every service in
 * every cluster of the app's region, with the task definition each one runs.
 * Read-only. This is what lets the map show what is actually deployed and
 * detect services that exist live but are missing from the declared topology.
 */

// DescribeServices accepts at most this many service ARNs per request.
const DESCRIBE_SERVICES_BATCH_SIZE = 10;

// A hard stop on pagination; the platform has a handful of clusters.
const MAX_PAGES_PER_LIST = 50;

export type EcsServiceSnapshot = {
  cluster: string;
  serviceName: string;
  status: string;
  desiredCount: number;
  runningCount: number;
  pendingCount: number;
  taskDefinition: string;
  rolloutState: string | null;
};

export type EcsTaskDefinitionSnapshot = {
  taskDefinition: string;
  family: string;
  revision: number;
  /** CPU units; 1024 units are one vCPU. */
  cpuUnits: number;
  memoryMb: number;
  cpuArchitecture: string | null;
  images: string[];
};

export type EcsInventory = {
  services: EcsServiceSnapshot[];
  taskDefinitions: EcsTaskDefinitionSnapshot[];
};

function parseAmount(value: string | undefined): number {
  const amount = Number.parseFloat(value ?? "");
  return Number.isFinite(amount) ? amount : 0;
}

/** ECS reports CPU as units ("1024") or vCPUs ("1 vCPU"). */
function parseCpuUnits(cpu: string | undefined): number {
  const amount = parseAmount(cpu);
  return Math.round(cpu?.includes("vCPU") ? amount * 1024 : amount);
}

/** ECS reports memory as MiB ("2048") or GB ("2 GB"). */
function parseMemoryMb(memory: string | undefined): number {
  const amount = parseAmount(memory);
  return Math.round(memory?.includes("GB") ? amount * 1024 : amount);
}

async function listClusterArns(client: EcsReader): Promise<string[]> {
  const arns: string[] = [];
  let nextToken: string | undefined;
  let pageCount = 0;
  do {
    const page = await client.send(
      new ListClustersCommand(nextToken ? { nextToken } : {})
    );
    arns.push(...(page.clusterArns ?? []));
    nextToken = page.nextToken;
    pageCount += 1;
  } while (nextToken !== undefined && pageCount < MAX_PAGES_PER_LIST);
  return arns;
}

async function listServiceArns(
  client: EcsReader,
  cluster: string
): Promise<string[]> {
  const arns: string[] = [];
  let nextToken: string | undefined;
  let pageCount = 0;
  do {
    const page = await client.send(
      new ListServicesCommand(nextToken ? { cluster, nextToken } : { cluster })
    );
    arns.push(...(page.serviceArns ?? []));
    nextToken = page.nextToken;
    pageCount += 1;
  } while (nextToken !== undefined && pageCount < MAX_PAGES_PER_LIST);
  return arns;
}

/** The cluster's name: ECS returns only the cluster's ARN. */
function clusterNameOf(service: Service): string {
  return service.clusterArn?.split("/").pop() ?? "";
}

function toServiceSnapshot(service: Service): EcsServiceSnapshot | null {
  const { serviceName, taskDefinition } = service;
  if (serviceName === undefined || taskDefinition === undefined) {
    return null;
  }
  return {
    cluster: clusterNameOf(service),
    serviceName,
    status: service.status ?? "",
    desiredCount: service.desiredCount ?? 0,
    runningCount: service.runningCount ?? 0,
    pendingCount: service.pendingCount ?? 0,
    taskDefinition,
    rolloutState: service.deployments?.[0]?.rolloutState ?? null,
  };
}

function toTaskDefinitionSnapshot(
  definition: TaskDefinition
): EcsTaskDefinitionSnapshot | null {
  const { family, taskDefinitionArn } = definition;
  if (taskDefinitionArn === undefined || family === undefined) {
    return null;
  }
  const images = (definition.containerDefinitions ?? []).flatMap((container) =>
    container.image === undefined ? [] : [container.image]
  );
  return {
    taskDefinition: taskDefinitionArn,
    family,
    revision: definition.revision ?? 0,
    cpuUnits: parseCpuUnits(definition.cpu),
    memoryMb: parseMemoryMb(definition.memory),
    cpuArchitecture: definition.runtimePlatform?.cpuArchitecture ?? null,
    images,
  };
}

/** The live ECS services of the app's region and the task definitions they run. */
export async function fetchEcsInventory(
  client: EcsReader
): Promise<Result<EcsInventory, CostAwsError>> {
  try {
    const services: EcsServiceSnapshot[] = [];
    const taskDefinitionArns = new Set<string>();

    // Clusters are listed one at a time: their number is not static, so this is
    // a sequential loop rather than a fixed set of promises.
    for (const cluster of await listClusterArns(client)) {
      const serviceArns = await listServiceArns(client, cluster);
      for (
        let offset = 0;
        offset < serviceArns.length;
        offset += DESCRIBE_SERVICES_BATCH_SIZE
      ) {
        const page = await client.send(
          new DescribeServicesCommand({
            cluster,
            services: serviceArns.slice(
              offset,
              offset + DESCRIBE_SERVICES_BATCH_SIZE
            ),
          })
        );
        for (const service of page.services ?? []) {
          const snapshot = toServiceSnapshot(service);
          if (snapshot !== null) {
            services.push(snapshot);
            taskDefinitionArns.add(snapshot.taskDefinition);
          }
        }
      }
    }

    const taskDefinitions: EcsTaskDefinitionSnapshot[] = [];
    for (const taskDefinition of [...taskDefinitionArns].sort()) {
      const page = await client.send(
        new DescribeTaskDefinitionCommand({ taskDefinition })
      );
      if (page.taskDefinition !== undefined) {
        const snapshot = toTaskDefinitionSnapshot(page.taskDefinition);
        if (snapshot !== null) {
          taskDefinitions.push(snapshot);
        }
      }
    }

    return new Ok({
      services: services.sort((a, b) =>
        a.serviceName.localeCompare(b.serviceName)
      ),
      taskDefinitions,
    });
  } catch (err) {
    return new Err(awsSourceError("ecs_inventory", err));
  }
}
