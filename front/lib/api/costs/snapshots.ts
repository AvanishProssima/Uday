import type { AlarmSnapshot } from "@app/lib/api/costs/sources/aws_alarms";
import type { BudgetSnapshot } from "@app/lib/api/costs/sources/aws_budgets";
import type {
  EcsServiceSnapshot,
  EcsTaskDefinitionSnapshot,
} from "@app/lib/api/costs/sources/aws_ecs";
import type { CostSnapshotWithDayRow } from "@app/lib/resources/cost_resource";
import type { CostPlatformStatusType } from "@app/types/cost";
import { z } from "zod";

/**
 * Typed readers for the collector's snapshot rows (spec #505). Payloads are
 * JSON written by an earlier version of the collector, so they are validated on
 * read; a row that no longer matches is skipped and counted, never trusted.
 */

export type PlatformQuota = {
  used: number;
  limit: number;
  unit: string;
  periodStart: string | null;
  periodEnd: string | null;
};

export type PlatformDetailValue = string | number | boolean | null;

export type PlatformSnapshotState = {
  status: Extract<
    CostPlatformStatusType,
    "quota_only" | "usage_only" | "not_connected" | "error"
  >;
  quota: PlatformQuota | null;
  details: Record<string, PlatformDetailValue>;
  error: string | null;
  lastSuccessDay: string | null;
};

export type CostSnapshots = {
  accounts: Array<{
    accountId: string;
    description: string | null;
    isCurrentAccount: boolean;
  }>;
  ecsServices: EcsServiceSnapshot[];
  taskDefinitions: EcsTaskDefinitionSnapshot[];
  /** UTC day the ECS inventory was last read, or null if it never was. */
  inventoryAsOfDay: string | null;
  alarms: AlarmSnapshot[];
  alarmsAsOfDay: string | null;
  budgets: BudgetSnapshot[];
  budgetAsOfDay: string | null;
  platforms: Array<{ platformId: string } & PlatformSnapshotState>;
  /** Rows that failed validation and were skipped. */
  rejectedRowCount: number;
};

const EcsServiceSchema = z.object({
  cluster: z.string(),
  serviceName: z.string(),
  status: z.string(),
  desiredCount: z.number(),
  runningCount: z.number(),
  pendingCount: z.number(),
  taskDefinition: z.string(),
  rolloutState: z.string().nullable(),
});

const EcsTaskDefinitionSchema = z.object({
  taskDefinition: z.string(),
  family: z.string(),
  revision: z.number(),
  cpuUnits: z.number(),
  memoryMb: z.number(),
  cpuArchitecture: z.string().nullable(),
  images: z.array(z.string()),
});

const AlarmSchema = z.object({
  alarmName: z.string(),
  state: z.enum(["OK", "ALARM", "INSUFFICIENT_DATA"]),
  stateReason: z.string().nullable(),
  namespace: z.string().nullable(),
  metricName: z.string().nullable(),
});

const BudgetSchema = z.object({
  budgetName: z.string(),
  timeUnit: z.string(),
  limitMicroUsd: z.number().nullable(),
  actualMicroUsd: z.number().nullable(),
  forecastMicroUsd: z.number().nullable(),
  includesCredit: z.boolean(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
});

const AccountSchema = z.object({
  // Tolerant on purpose: the current-account marker is load-bearing (the
  // collector keeps it when the identity fetch fails), so a row written
  // without a description must not be rejected wholesale.
  description: z.string().nullable().default(null),
  isCurrentAccount: z.boolean().optional(),
});

const PlatformQuotaSchema = z.object({
  used: z.number(),
  limit: z.number(),
  unit: z.string(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
});

const PlatformSchema = z.object({
  status: z.enum(["quota_only", "usage_only", "not_connected", "error"]),
  quota: PlatformQuotaSchema.nullable(),
  details: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])),
  error: z.string().nullable(),
  lastSuccessDay: z.string().nullable(),
});

type FamilyItem<T> = { key: string; day: string; value: T };

/** Read one family's rows through its schema, skipping what does not match. */
function readFamily<T>(
  rows: readonly CostSnapshotWithDayRow[],
  kind: CostSnapshotWithDayRow["kind"],
  schema: z.ZodType<T>
): { items: FamilyItem<T>[]; rejected: number } {
  const items: FamilyItem<T>[] = [];
  let rejected = 0;
  for (const row of rows) {
    if (row.kind !== kind) {
      continue;
    }
    const parsed = schema.safeParse(row.payload);
    if (parsed.success) {
      items.push({ key: row.key, day: row.day, value: parsed.data });
    } else {
      rejected += 1;
    }
  }
  return { items, rejected };
}

/** A family's rows are always written together, so they share one day. */
function familyDay(items: readonly FamilyItem<unknown>[]): string | null {
  return items[0]?.day ?? null;
}

export function readCostSnapshots(
  rows: readonly CostSnapshotWithDayRow[]
): CostSnapshots {
  const accounts = readFamily(rows, "account", AccountSchema);
  const ecsServices = readFamily(rows, "ecs_service", EcsServiceSchema);
  const taskDefinitions = readFamily(
    rows,
    "task_definition",
    EcsTaskDefinitionSchema
  );
  const alarms = readFamily(rows, "alarm", AlarmSchema);
  const budgets = readFamily(rows, "budget", BudgetSchema);
  const platformRows = readFamily(rows, "platform", PlatformSchema);

  return {
    accounts: accounts.items.map((item) => ({
      accountId: item.key,
      // The schema's default fills an absent description at runtime; the
      // ZodType<T> erasure keeps undefined in the static type, so map it.
      description: item.value.description ?? null,
      isCurrentAccount: item.value.isCurrentAccount === true,
    })),
    ecsServices: ecsServices.items.map((item) => item.value),
    taskDefinitions: taskDefinitions.items.map((item) => item.value),
    inventoryAsOfDay: familyDay(ecsServices.items),
    alarms: alarms.items.map((item) => item.value),
    alarmsAsOfDay: familyDay(alarms.items),
    budgets: budgets.items.map((item) => item.value),
    budgetAsOfDay: familyDay(budgets.items),
    platforms: platformRows.items.map((item) => ({
      platformId: item.key,
      ...item.value,
    })),
    rejectedRowCount:
      accounts.rejected +
      ecsServices.rejected +
      taskDefinitions.rejected +
      alarms.rejected +
      budgets.rejected +
      platformRows.rejected,
  };
}
