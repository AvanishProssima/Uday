import type {
  CostPlatformCategoryType,
  CostPlatformIdType,
} from "@app/types/cost";

/**
 * The paid-platform ledger of the Cost & Architecture dashboard (spec #505):
 * every platform the product pays for, and how each one's number is known.
 */

export type CostPlatformKind = "aws" | "api" | "manual" | "llm";

export type CostPlatformDefinition = {
  id: CostPlatformIdType;
  label: string;
  kind: CostPlatformKind;
  category: CostPlatformCategoryType;
  /** What the platform is used for and how it is billed. */
  note: string;
  /** The environment variable an `api` platform needs. */
  envVar: string | null;
  /**
   * False for rows that are informational and already covered by another row,
   * so the ledger total never double counts them.
   */
  countsTowardTotal: boolean;
};

export const COST_PLATFORMS: readonly CostPlatformDefinition[] = [
  {
    id: "aws",
    label: "AWS",
    kind: "aws",
    category: "cloud",
    note: "Measured from Cost Explorer, per linked account and service.",
    envVar: null,
    countsTowardTotal: true,
  },
  {
    id: "llm",
    label: "Model usage (recorded by Uday)",
    kind: "llm",
    category: "ai",
    note: "List-price cost of the tokens Uday recorded per run. Bedrock's share is already inside the AWS line, so this row is shown for attribution and is not added to the total.",
    envVar: null,
    countsTowardTotal: false,
  },
  {
    id: "firecrawl",
    label: "Firecrawl",
    kind: "api",
    category: "ai",
    note: "Web search and scraping, billed in credits.",
    envVar: "UDAY_MANAGED_FIRECRAWL_API_KEY",
    countsTowardTotal: false,
  },
  {
    id: "browserless",
    label: "Browserless",
    kind: "api",
    category: "infrastructure",
    note: "Headless browser for web sessions, billed in units.",
    envVar: "UDAY_MANAGED_BROWSERLESS_API_KEY",
    countsTowardTotal: false,
  },
  {
    id: "e2b",
    label: "E2B",
    kind: "api",
    category: "infrastructure",
    note: "Agent sandboxes. The API exposes no usage or billing data, so only live sandboxes are counted.",
    envVar: "E2B_API_KEY",
    countsTowardTotal: false,
  },
  {
    id: "workos",
    label: "WorkOS",
    kind: "api",
    category: "auth",
    note: "Sign-in (AuthKit), billed per monthly active user.",
    envVar: "WORKOS_API_KEY",
    countsTowardTotal: false,
  },
  {
    id: "hostinger",
    label: "Hostinger",
    kind: "manual",
    category: "infrastructure",
    note: "Static hosting of the web app. No billing API: enter the monthly amount.",
    envVar: null,
    countsTowardTotal: true,
  },
  {
    id: "sendgrid",
    label: "SendGrid",
    kind: "manual",
    category: "communication",
    note: "Transactional email. No billing API wired: enter the monthly amount.",
    envVar: null,
    countsTowardTotal: true,
  },
  {
    id: "novu",
    label: "Novu",
    kind: "manual",
    category: "communication",
    note: "Notifications. No billing API wired: enter the monthly amount.",
    envVar: null,
    countsTowardTotal: true,
  },
  {
    id: "razorpay",
    label: "Razorpay",
    kind: "manual",
    category: "payments",
    note: "Payment collection. Fees are not read automatically: enter the monthly amount.",
    envVar: null,
    countsTowardTotal: true,
  },
  {
    id: "zai",
    label: "Z.ai",
    kind: "manual",
    category: "ai",
    note: "GLM models through a direct API key. No billing API wired: enter the monthly amount.",
    envVar: null,
    countsTowardTotal: true,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    kind: "manual",
    category: "ai",
    note: "DeepSeek models through a direct API key. No billing API wired: enter the monthly amount.",
    envVar: null,
    countsTowardTotal: true,
  },
];

/** The platforms whose monthly amount the operator enters by hand. */
export const MANUAL_COST_PLATFORMS: readonly CostPlatformDefinition[] =
  COST_PLATFORMS.filter((platform) => platform.kind === "manual");

export function isManualCostPlatform(platformId: string): boolean {
  return MANUAL_COST_PLATFORMS.some((platform) => platform.id === platformId);
}

export function getCostPlatform(
  platformId: CostPlatformIdType
): CostPlatformDefinition {
  const platform = COST_PLATFORMS.find(
    (candidate) => candidate.id === platformId
  );
  if (platform === undefined) {
    throw new Error(`Unknown cost platform: ${platformId}`);
  }
  return platform;
}
