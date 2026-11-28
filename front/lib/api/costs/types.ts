import type {
  CostCollectionSourceResultType,
  CostCollectionTriggerType,
  CostPlatformCategoryType,
  CostPlatformIdType,
  CostPlatformStatusType,
} from "@app/types/cost";

/**
 * The Cost & Architecture dashboard payload (spec #505), as returned by
 * `GET /api/w/:wId/cost`. One request, one consistent snapshot for all four
 * tabs. Every amount is integer micro-USD unless its name says otherwise.
 */

export type CostRecordTypeSplit = {
  usageMicroUsd: number;
  /** Negative. Promotional credits applied against usage. */
  creditMicroUsd: number;
  taxMicroUsd: number;
  refundMicroUsd: number;
  /** Everything else AWS bills as a record type (fees, discounts). */
  otherMicroUsd: number;
  /** usage + tax + refund + other + credits. */
  netMicroUsd: number;
};

export type CostAccountSpend = CostRecordTypeSplit & {
  accountId: string;
  description: string | null;
  isCurrentAccount: boolean;
};

export type CostDailyPoint = {
  day: string;
  accounts: CostAccountSpend[];
  totals: CostRecordTypeSplit;
};

export type CostServiceSpend = {
  service: string;
  usageMicroUsd: number;
  /** Spend on the same service over the previous period of equal length. */
  previousUsageMicroUsd: number;
  accounts: Array<{ accountId: string; usageMicroUsd: number }>;
};

export type CostBudgetView = {
  budgetName: string;
  limitMicroUsd: number | null;
  actualMicroUsd: number | null;
  forecastMicroUsd: number | null;
  periodStart: string | null;
  /** UTC day the budget was last read. */
  asOfDay: string;
};

export type CostRunRate = {
  /** Average gross usage per day over the last 7 complete days, per day. */
  udayMicroUsd: number;
  otherMicroUsd: number;
  totalMicroUsd: number;
  firstDay: string;
  lastDay: string;
};

export type CostAlertSeverity = "critical" | "warning" | "info";

export type CostAlert = {
  id: string;
  severity: CostAlertSeverity;
  title: string;
  detail: string;
};

export type CostDashboardPlatform = {
  id: CostPlatformIdType;
  label: string;
  kind: "aws" | "api" | "manual" | "llm";
  category: CostPlatformCategoryType;
  note: string;
  envVar: string | null;
  status: CostPlatformStatusType;
  /**
   * False for rows that are informational and already covered by another row,
   * so a platform total never double counts them.
   */
  countsTowardTotal: boolean;
  /** Gross spend over the selected period, when it can be measured. */
  periodMicroUsd: number | null;
  /** Gross spend of the current calendar month so far, when it can be measured. */
  monthMicroUsd: number | null;
  quota: {
    used: number;
    limit: number;
    unit: string;
    periodStart: string | null;
    periodEnd: string | null;
  } | null;
  details: Record<string, string | number | boolean | null>;
  error: string | null;
  /** UTC day the platform's state was last successfully read. */
  asOfDay: string | null;
};

export type CostArchitectureState =
  | "healthy"
  | "warning"
  | "critical"
  | "inactive"
  | "unknown";

export type CostArchitectureZone =
  | "edge"
  | "compute"
  | "data"
  | "network"
  | "external";

export type CostArchitectureNode = {
  id: string;
  label: string;
  sublabel: string | null;
  zone: CostArchitectureZone;
  /** Position on the map's grid. */
  column: number;
  row: number;
  description: string;
  /** The ECS service this node stands for, by name suffix; null otherwise. */
  ecsService: string | null;
  state: CostArchitectureState;
  stateDetail: string | null;
  ecs: {
    cluster: string;
    serviceName: string;
    desiredCount: number;
    runningCount: number;
    pendingCount: number;
    /** `family:revision` of the task definition in use. */
    taskDefinition: string;
    cpuUnits: number;
    memoryMb: number;
    cpuArchitecture: string | null;
  } | null;
  /** Gross usage over the selected period that this node accounts for. */
  usageMicroUsd: number | null;
  /** True when the amount is apportioned by a model rather than measured. */
  isEstimatedCost: boolean;
  alarms: Array<{ alarmName: string; state: CostArchitectureAlarmState }>;
  consolePath: string | null;
};

export type CostArchitectureEdge = {
  from: string;
  to: string;
  label: string | null;
};

export type CostArchitectureUnmappedSpend = {
  service: string;
  usageType: string;
  usageMicroUsd: number;
};

export type CostArchitectureAlarmState = "OK" | "ALARM" | "INSUFFICIENT_DATA";

export type CostArchitectureZoneLayout = {
  id: CostArchitectureZone;
  label: string;
  columnStart: number;
  columnEnd: number;
  rowStart: number;
  rowEnd: number;
};

export type CostArchitecture = {
  nodes: CostArchitectureNode[];
  edges: CostArchitectureEdge[];
  zones: CostArchitectureZoneLayout[];
  /** AWS region the platform runs in, for console links; null if not configured. */
  region: string | null;
  /** Dependencies true of every service that the map deliberately leaves out. */
  undrawnNote: string;
  /** ECS services running live that the declared topology does not know. */
  unmappedServices: string[];
  /** Services the topology declares that were not found live. */
  missingServices: string[];
  unmappedSpend: CostArchitectureUnmappedSpend[];
  /** Current-account usage over the period that no node accounts for. */
  unmappedUsageMicroUsd: number;
  /** Current-account usage over the period that nodes account for. */
  mappedUsageMicroUsd: number;
  /** False when the live inventory could not be read: node state is then unknown. */
  isInventoryAvailable: boolean;
  /** UTC day the live inventory was last read. */
  inventoryAsOfDay: string | null;
  /** Alarms no node claims (lambdas, canaries). */
  unassignedAlarms: Array<{
    alarmName: string;
    state: CostArchitectureAlarmState;
  }>;
  /** UTC day alarms were last read. */
  alarmsAsOfDay: string | null;
  /**
   * The Fargate pool over the period and how much of it the model could place
   * on services; null when the account has no Fargate spend.
   */
  fargate: {
    poolMicroUsd: number;
    allocatedServiceCount: number;
  } | null;
};

export type CostWorkspaceModelSpend = {
  providerId: string;
  modelId: string;
  costMicroUsd: number;
};

export type CostWorkspaceAttribution = {
  /** The workspace's string identifier. */
  workspaceId: string;
  workspaceName: string;
  /** List-price cost of the model tokens recorded for this workspace. */
  directMicroUsd: number;
  promptTokens: number;
  completionTokens: number;
  runCount: number;
  models: CostWorkspaceModelSpend[];
  /**
   * This workspace's share of shared infrastructure, apportioned by its share
   * of LLM spend. An estimate, null when there is no LLM spend to share by.
   */
  allocatedMicroUsd: number | null;
};

export type CostDashboardRun = {
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "success" | "partial" | "failed";
  trigger: CostCollectionTriggerType;
  sources: CostCollectionSourceResultType[];
};

export type GetCostDashboardResponseBody = {
  generatedAt: string;
  period: {
    startDay: string;
    endDay: string;
    days: number;
    previousStartDay: string;
    previousEndDay: string;
    /** Days of the period that actually have data. */
    coveredDays: number;
    previousCoveredDays: number;
  };
  /** The newest day any AWS fact exists for. */
  latestDataDay: string | null;
  /** The account the app runs in: "Uday's own" spend. Null if unidentified. */
  currentAccountId: string | null;
  accounts: Array<{
    accountId: string;
    description: string | null;
    isCurrentAccount: boolean;
  }>;
  overview: {
    totals: CostRecordTypeSplit;
    totalsByAccount: CostAccountSpend[];
    previousTotals: CostRecordTypeSplit;
    monthToDate: CostRecordTypeSplit;
    monthToDateByAccount: CostAccountSpend[];
    series: CostDailyPoint[];
    services: CostServiceSpend[];
    runRate: CostRunRate | null;
    budget: CostBudgetView | null;
  };
  alerts: CostAlert[];
  platforms: CostDashboardPlatform[];
  architecture: CostArchitecture;
  workspaces: CostWorkspaceAttribution[];
  collector: {
    latestRun: CostDashboardRun | null;
    /** No successful read for more than 30 hours. */
    isStale: boolean;
  };
};

export type PostCostCollectResponseBody = {
  started: boolean;
};

export type CostManualEntryView = {
  platform: CostPlatformIdType;
  /** First day of the calendar month, `YYYY-MM-DD`. */
  month: string;
  amountMicroUsd: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  note: string | null;
};

export type PutCostManualEntryRequestBody = {
  platform: string;
  /** `YYYY-MM-DD`; any day is accepted and rounded to the month's first day. */
  month: string;
  /** The monthly amount in USD. */
  amountUsd: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  note: string | null;
};

export type PutCostManualEntryResponseBody = {
  entry: CostManualEntryView;
};

export type DeleteCostManualEntryResponseBody = {
  deleted: boolean;
};
