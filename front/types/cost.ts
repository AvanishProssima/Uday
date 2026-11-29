/**
 * Storage-level types for the Cost & Architecture dashboard (spec #505). The
 * serialized dashboard payload lives in `lib/api/costs/types.ts`.
 */

/** Overall outcome of one collector execution. */
export type CostCollectionRunStatusType =
  | "running"
  | "success"
  | "partial"
  | "failed";

/** What started a collection. */
export type CostCollectionTriggerType = "schedule" | "manual";

/** Outcome of a single source inside a collection run. */
export type CostSourceStatusType = "success" | "not_configured" | "error";

export type CostCollectionSourceResultType = {
  id: string;
  status: CostSourceStatusType;
  durationMs: number;
  /** Set when status is "error"; never carries credentials. */
  error?: string;
  /** Short, credential-free facts about what the source produced. */
  summary?: Record<string, string | number | boolean>;
};

/** Families of rows stored in `cost_snapshots`. */
export type CostSnapshotKindType =
  | "account"
  | "ecs_service"
  | "task_definition"
  | "alarm"
  | "budget"
  | "platform";

/** What a platform is for; drives grouping in the ledger. */
export type CostPlatformCategoryType =
  | "cloud"
  | "ai"
  | "infrastructure"
  | "auth"
  | "payments"
  | "communication";

/** How a platform's number is known. */
export type CostPlatformStatusType =
  | "measured"
  | "quota_only"
  | "usage_only"
  | "manual"
  | "not_connected"
  | "error";

/** Platform identifiers of the paid-platform ledger. */
export type CostPlatformIdType =
  | "aws"
  | "firecrawl"
  | "browserless"
  | "e2b"
  | "workos"
  | "hostinger"
  | "sendgrid"
  | "novu"
  | "razorpay"
  | "zai"
  | "deepseek"
  | "llm";
