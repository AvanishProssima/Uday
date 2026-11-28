import type { AlarmSnapshot } from "@app/lib/api/costs/sources/aws_alarms";
import type {
  EcsServiceSnapshot,
  EcsTaskDefinitionSnapshot,
} from "@app/lib/api/costs/sources/aws_ecs";
import type { CostAwsFactRow } from "@app/lib/resources/cost_resource";

/**
 * Builders for Cost & Architecture test data (spec #505). Usage types and
 * service names are the ones Cost Explorer really returns for this platform
 * (captured 2026-11-28), so tests exercise the shapes production sees.
 */

export const UDAY_ACCOUNT_ID = "372303522230";
export const OTHER_ACCOUNT_ID = "266735844563";

/** A record-type row: the usage / credit / tax split for one account-day. */
export function recordTypeFact({
  day,
  linkedAccount = UDAY_ACCOUNT_ID,
  recordType,
  amountMicroUsd,
}: {
  day: string;
  linkedAccount?: string;
  recordType: string;
  amountMicroUsd: number;
}): CostAwsFactRow {
  return {
    day,
    linkedAccount,
    service: "",
    usageType: "",
    recordType,
    amountMicroUsd,
    usageQuantity: null,
    usageUnit: null,
    estimated: false,
  };
}

/** A service x usage-type row: where one account-day's usage comes from. */
export function detailFact({
  day,
  linkedAccount = UDAY_ACCOUNT_ID,
  service,
  usageType,
  amountMicroUsd,
  usageQuantity = 1,
  usageUnit = "Hrs",
}: {
  day: string;
  linkedAccount?: string;
  service: string;
  usageType: string;
  amountMicroUsd: number;
  usageQuantity?: number;
  usageUnit?: string;
}): CostAwsFactRow {
  return {
    day,
    linkedAccount,
    service,
    usageType,
    recordType: "Usage",
    amountMicroUsd,
    usageQuantity,
    usageUnit,
    estimated: false,
  };
}

export function ecsService({
  serviceName,
  taskDefinition,
  cluster = "prossima-prod-ecs",
  desiredCount = 1,
  runningCount = desiredCount,
  pendingCount = 0,
  status = "ACTIVE",
  rolloutState = "COMPLETED",
}: {
  serviceName: string;
  taskDefinition: string;
  cluster?: string;
  desiredCount?: number;
  runningCount?: number;
  pendingCount?: number;
  status?: string;
  rolloutState?: string | null;
}): EcsServiceSnapshot {
  return {
    cluster,
    serviceName,
    status,
    desiredCount,
    runningCount,
    pendingCount,
    taskDefinition,
    rolloutState,
  };
}

export function ecsTaskDefinition({
  taskDefinition,
  family,
  revision,
  cpuUnits,
  memoryMb,
  cpuArchitecture = "X86_64",
}: {
  taskDefinition: string;
  family: string;
  revision: number;
  cpuUnits: number;
  memoryMb: number;
  cpuArchitecture?: string | null;
}): EcsTaskDefinitionSnapshot {
  return {
    taskDefinition,
    family,
    revision,
    cpuUnits,
    memoryMb,
    cpuArchitecture,
    images: [
      `372303522230.dkr.ecr.ap-southeast-2.amazonaws.com/uday/${family}:latest`,
    ],
  };
}

export function alarm({
  alarmName,
  state = "OK",
  namespace = "AWS/ECS",
  metricName = "LiveTaskCount",
}: {
  alarmName: string;
  state?: AlarmSnapshot["state"];
  namespace?: string;
  metricName?: string;
}): AlarmSnapshot {
  return {
    alarmName,
    state,
    stateReason: null,
    namespace,
    metricName,
  };
}
