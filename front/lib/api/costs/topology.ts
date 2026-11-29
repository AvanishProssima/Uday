import type {
  CostArchitectureEdge,
  CostArchitectureZone,
} from "@app/lib/api/costs/types";

/**
 * The declared topology of the Uday platform for the Cost & Architecture map
 * (spec #505): which nodes exist, how they connect, and which of them a given
 * piece of AWS spend belongs to.
 *
 * AWS APIs cannot know that front-workers talks to Temporal or that web-session
 * drives Browserless, so the shape is declared here, next to the code, and
 * enriched with live state by the collector (ECS services, task definitions,
 * alarms). Two drift signals keep it honest: a live ECS service no node claims
 * is reported as unmapped, and spend no rule claims is reported as unmapped.
 *
 * Nodes are placed on an explicit grid (column, row) rather than auto-laid-out:
 * the layout is then deterministic and reviewable in code.
 */

export type TopologyCostRule =
  /** Matches the usage type without its region prefix (e.g. `NatGateway-Hours`). */
  | { usageTypeStartsWith: string }
  | { usageTypeIncludes: string }
  /** Matches the Cost Explorer service name (e.g. `ECR`). */
  | { serviceIncludes: string };

export type TopologyNode = {
  id: string;
  label: string;
  sublabel: string | null;
  zone: CostArchitectureZone;
  column: number;
  row: number;
  description: string;
  /** ECS service this node is, by the suffix of its live name (`front-api`). */
  ecsService: string | null;
  /** Substrings of the CloudWatch alarm names that watch this node. */
  alarmKeys: readonly string[];
  costRules: readonly TopologyCostRule[];
  /** AWS console path, with `{region}` substituted at read time. */
  consolePath: string | null;
};

const ECS_CONSOLE_PATH =
  "https://{region}.console.aws.amazon.com/ecs/home?region={region}#/clusters";

function ecsNode({
  ecsService,
  label,
  sublabel,
  column,
  row,
  description,
  consolePath,
  costRules = [],
  extraAlarmKeys = [],
}: {
  ecsService: string;
  label: string;
  sublabel: string;
  column: number;
  row: number;
  description: string;
  consolePath: string | null;
  costRules?: readonly TopologyCostRule[];
  extraAlarmKeys?: readonly string[];
}): TopologyNode {
  return {
    id: ecsService,
    label,
    sublabel,
    zone: "compute",
    column,
    row,
    description,
    ecsService,
    // Every ECS service is watched by its own no-running-task alarm.
    alarmKeys: [`${ecsService}-no-running-task`, ...extraAlarmKeys],
    costRules,
    consolePath,
  };
}

const ECS_SERVICE_CONSOLE_PATH = `${ECS_CONSOLE_PATH}/{cluster}/services/{service}/health`;

export const TOPOLOGY_ZONES: ReadonlyArray<{
  id: CostArchitectureZone;
  label: string;
  columnStart: number;
  columnEnd: number;
  rowStart: number;
  rowEnd: number;
}> = [
  {
    id: "edge",
    label: "Edge",
    columnStart: 0,
    columnEnd: 2,
    rowStart: 0,
    rowEnd: 1,
  },
  {
    id: "compute",
    label: "Compute · ECS Fargate",
    columnStart: 0,
    columnEnd: 2,
    rowStart: 2,
    rowEnd: 5,
  },
  {
    id: "external",
    label: "External services",
    columnStart: 3,
    columnEnd: 3,
    rowStart: 2,
    rowEnd: 5,
  },
  {
    id: "data",
    label: "Data",
    columnStart: 0,
    columnEnd: 2,
    rowStart: 6,
    rowEnd: 9,
  },
  {
    id: "network",
    label: "Network",
    columnStart: 3,
    columnEnd: 3,
    rowStart: 6,
    rowEnd: 9,
  },
];

export const TOPOLOGY_NODES: readonly TopologyNode[] = [
  // ── Edge ──────────────────────────────────────────────────────────────────
  {
    id: "users",
    label: "Users",
    sublabel: "web · agents · API clients",
    zone: "edge",
    column: 0,
    row: 0,
    description: "Everyone and everything that reaches the platform.",
    ecsService: null,
    alarmKeys: [],
    costRules: [],
    consolePath: null,
  },
  {
    id: "hostinger-spa",
    label: "Web app (static)",
    sublabel: "Hostinger",
    zone: "edge",
    column: 1,
    row: 0,
    description:
      "The single-page app, served as static files by Hostinger. Billed by Hostinger, not AWS.",
    ecsService: null,
    alarmKeys: [],
    costRules: [],
    consolePath: null,
  },
  {
    id: "alb",
    label: "Load balancer",
    sublabel: "api.prossimatech.com",
    zone: "edge",
    column: 2,
    row: 0,
    description: "The public application load balancer in front of front-api.",
    ecsService: null,
    alarmKeys: ["front-api-tg-unhealthy"],
    // Shared by the egress network load balancer: the bill has one line for both.
    costRules: [{ usageTypeStartsWith: "LoadBalancerUsage" }],
    consolePath:
      "https://{region}.console.aws.amazon.com/ec2/home?region={region}#LoadBalancers:",
  },
  {
    id: "workos",
    label: "WorkOS",
    sublabel: "sign-in",
    zone: "edge",
    column: 1,
    row: 1,
    description: "Sign-in and sessions through WorkOS AuthKit.",
    ecsService: null,
    alarmKeys: [],
    costRules: [],
    consolePath: null,
  },

  // ── Compute ───────────────────────────────────────────────────────────────
  ecsNode({
    ecsService: "front-api",
    label: "front-api",
    sublabel: "HTTP API",
    column: 0,
    row: 2,
    description:
      "Serves every /api request, including the agent conversation API.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
    extraAlarmKeys: ["front-api-target-5xx"],
  }),
  ecsNode({
    ecsService: "front-workers",
    label: "front-workers",
    sublabel: "agent loops · schedules",
    column: 1,
    row: 2,
    description:
      "Runs Temporal activities: agent loops, scheduled jobs and the cost collector itself.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
    extraAlarmKeys: ["front-workers-memory-high"],
  }),
  ecsNode({
    ecsService: "core",
    label: "core",
    sublabel: "search · retrieval",
    column: 2,
    row: 2,
    description: "Search and retrieval engine over Qdrant and OpenSearch.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),
  ecsNode({
    ecsService: "oauth",
    label: "oauth",
    sublabel: "connections",
    column: 0,
    row: 3,
    description:
      "OAuth connections to external products (Gmail, Slack, GitHub...).",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),
  ecsNode({
    ecsService: "connectors",
    label: "connectors",
    sublabel: "data sources",
    column: 1,
    row: 3,
    description: "Reads and syncs workspace data sources.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
    extraAlarmKeys: ["connectors-target-5xx", "connectors-tg-unhealthy"],
  }),
  ecsNode({
    ecsService: "connectors-workers",
    label: "connectors-workers",
    sublabel: "sync jobs",
    column: 2,
    row: 3,
    description: "Background jobs for connectors.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),
  ecsNode({
    ecsService: "temporal",
    label: "Temporal",
    sublabel: "workflow engine",
    column: 0,
    row: 4,
    description:
      "Self-hosted workflow engine that drives the background workers.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),
  ecsNode({
    ecsService: "litellm",
    label: "LiteLLM",
    sublabel: "model proxy",
    column: 1,
    row: 4,
    description: "OpenAI-compatible proxy in front of Bedrock.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),
  ecsNode({
    ecsService: "web-session",
    label: "web-session",
    sublabel: "browser sessions",
    column: 2,
    row: 4,
    description: "Relay for agent web sessions through Browserless.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),
  ecsNode({
    ecsService: "tika",
    label: "tika",
    sublabel: "text extraction",
    column: 0,
    row: 5,
    description: "Extracts text from documents.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),
  ecsNode({
    ecsService: "egress-proxy",
    label: "egress-proxy",
    sublabel: "sandbox egress",
    column: 1,
    row: 5,
    description: "Controlled network egress for agent sandboxes.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
    extraAlarmKeys: ["egress-proxy-tg-unhealthy"],
  }),
  ecsNode({
    ecsService: "datadog-agent",
    label: "datadog-agent",
    sublabel: "scaled to zero",
    column: 2,
    row: 5,
    description: "Monitoring agent kept defined but not running.",
    consolePath: ECS_SERVICE_CONSOLE_PATH,
  }),

  // ── External services ─────────────────────────────────────────────────────
  ...(
    [
      ["browserless", "Browserless", "headless browser", 2],
      ["firecrawl", "Firecrawl", "web search", 3],
      ["e2b", "E2B", "agent sandboxes", 4],
      ["zai-deepseek", "Z.ai · DeepSeek", "direct model keys", 5],
    ] as const
  ).map<TopologyNode>(([id, label, sublabel, row]) => ({
    id,
    label,
    sublabel,
    zone: "external",
    column: 3,
    row,
    description: "Third-party service billed outside AWS.",
    ecsService: null,
    alarmKeys: [],
    costRules: [],
    consolePath: null,
  })),

  // ── Data ──────────────────────────────────────────────────────────────────
  {
    id: "rds-app",
    label: "RDS · app",
    sublabel: "PostgreSQL",
    zone: "data",
    column: 0,
    row: 6,
    description:
      "The application databases. One usage type covers every database of this size, so its cost is split evenly with the Temporal database.",
    ecsService: null,
    alarmKeys: [],
    costRules: [
      { usageTypeStartsWith: "InstanceUsage:db." },
      { usageTypeStartsWith: "RDS:" },
    ],
    consolePath:
      "https://{region}.console.aws.amazon.com/rds/home?region={region}#databases:",
  },
  {
    id: "rds-temporal",
    label: "RDS · Temporal",
    sublabel: "PostgreSQL",
    zone: "data",
    column: 1,
    row: 6,
    description: "Temporal's own database.",
    ecsService: null,
    alarmKeys: [],
    costRules: [
      { usageTypeStartsWith: "InstanceUsage:db." },
      { usageTypeStartsWith: "RDS:" },
    ],
    consolePath:
      "https://{region}.console.aws.amazon.com/rds/home?region={region}#databases:",
  },
  {
    id: "redis",
    label: "Redis",
    sublabel: "2 groups · 1 node each",
    zone: "data",
    column: 2,
    row: 6,
    description: "Sessions, rate limits and queues, plus a rebuildable cache.",
    ecsService: null,
    alarmKeys: [],
    costRules: [{ usageTypeStartsWith: "NodeUsage:cache." }],
    consolePath:
      "https://{region}.console.aws.amazon.com/elasticache/home?region={region}#/redis",
  },
  {
    id: "opensearch",
    label: "OpenSearch",
    sublabel: "search index",
    zone: "data",
    column: 0,
    row: 7,
    description: "The application search index.",
    ecsService: null,
    alarmKeys: [],
    costRules: [
      { usageTypeStartsWith: "ESInstance:" },
      { usageTypeStartsWith: "ES:" },
    ],
    consolePath:
      "https://{region}.console.aws.amazon.com/aos/home?region={region}#opensearch",
  },
  {
    id: "qdrant",
    label: "Qdrant",
    sublabel: "2 × EC2",
    zone: "data",
    column: 1,
    row: 7,
    description: "Self-hosted vector database on two EC2 instances.",
    ecsService: null,
    alarmKeys: [],
    costRules: [
      { usageTypeStartsWith: "BoxUsage:" },
      { usageTypeStartsWith: "EBS:" },
    ],
    consolePath:
      "https://{region}.console.aws.amazon.com/ec2/home?region={region}#Instances:",
  },
  {
    id: "s3",
    label: "S3",
    sublabel: "uploads · files",
    zone: "data",
    column: 2,
    row: 7,
    description: "Workspace files and uploads.",
    ecsService: null,
    alarmKeys: [],
    costRules: [{ serviceIncludes: "Simple Storage Service" }],
    consolePath: "https://s3.console.aws.amazon.com/s3/home?region={region}",
  },
  {
    id: "ecr",
    label: "ECR",
    sublabel: "container images",
    zone: "data",
    column: 0,
    row: 8,
    description: "Container images every service runs from.",
    ecsService: null,
    alarmKeys: [],
    costRules: [{ serviceIncludes: "ECR" }],
    consolePath:
      "https://{region}.console.aws.amazon.com/ecr/private-registry/repositories?region={region}",
  },
  {
    id: "secrets-manager",
    label: "Secrets Manager",
    sublabel: "service secrets",
    zone: "data",
    column: 1,
    row: 8,
    description: "The secrets each service reads at start.",
    ecsService: null,
    alarmKeys: [],
    costRules: [{ serviceIncludes: "Secrets Manager" }],
    consolePath:
      "https://{region}.console.aws.amazon.com/secretsmanager/home?region={region}#/listSecrets",
  },
  {
    id: "bedrock",
    label: "Bedrock",
    sublabel: "model inference",
    zone: "data",
    column: 2,
    row: 8,
    description: "Model inference behind LiteLLM.",
    ecsService: null,
    alarmKeys: [],
    costRules: [{ serviceIncludes: "Bedrock" }],
    consolePath:
      "https://{region}.console.aws.amazon.com/bedrock/home?region={region}#/model-catalog",
  },
  {
    id: "cloudwatch",
    label: "CloudWatch",
    sublabel: "logs · metrics · alarms",
    zone: "data",
    column: 0,
    row: 9,
    description: "Logs, metrics and the alarms this map reads for health.",
    ecsService: null,
    alarmKeys: [],
    costRules: [{ serviceIncludes: "CloudWatch" }],
    consolePath:
      "https://{region}.console.aws.amazon.com/cloudwatch/home?region={region}",
  },
  {
    id: "shared-aws",
    label: "Other AWS services",
    sublabel: "KMS · Config · Trail…",
    zone: "data",
    column: 1,
    row: 9,
    description:
      "Small shared services: KMS, AWS Config, CloudTrail, Route 53 and the Cost Explorer requests this dashboard itself makes.",
    ecsService: null,
    alarmKeys: [],
    costRules: [
      { serviceIncludes: "Key Management Service" },
      { serviceIncludes: "AWS Config" },
      { serviceIncludes: "CloudTrail" },
      { serviceIncludes: "Route 53" },
      { serviceIncludes: "Cost Explorer" },
    ],
    consolePath: null,
  },

  // ── Network ───────────────────────────────────────────────────────────────
  ...(
    [
      [
        "nat",
        "NAT gateway",
        "outbound traffic",
        ["NatGateway", "DataProcessing-"],
      ],
      ["vpc-endpoints", "VPC endpoints", "ECR interfaces", ["VpcEndpoint"]],
      ["public-ipv4", "Public IPv4", "addresses in use", ["PublicIPv4"]],
      [
        "data-transfer",
        "Data transfer",
        "cross-AZ · outbound",
        ["DataTransfer"],
      ],
    ] as const
  ).map<TopologyNode>(([id, label, sublabel, usageTypePrefixes], index) => ({
    id,
    label,
    sublabel,
    zone: "network",
    column: 3,
    row: 6 + index,
    description: "Shared networking cost of the VPC; not tied to one service.",
    ecsService: null,
    alarmKeys: [],
    costRules: usageTypePrefixes.map((prefix) => ({
      usageTypeStartsWith: prefix,
    })),
    consolePath:
      "https://{region}.console.aws.amazon.com/vpcconsole/home?region={region}#vpcs:",
  })),
];

/** Not drawn, so the map stays readable: true of every ECS service alike. */
export const TOPOLOGY_UNDRAWN_DEPENDENCIES =
  "Not drawn: every ECS service pulls its image from ECR, writes logs and metrics to CloudWatch, and reads its secrets from Secrets Manager.";

export const TOPOLOGY_EDGES: ReadonlyArray<{
  from: string;
  to: string;
  label: string | null;
}> = [
  { from: "users", to: "hostinger-spa", label: null },
  { from: "users", to: "alb", label: "https" },
  { from: "users", to: "workos", label: "sign-in" },
  { from: "hostinger-spa", to: "alb", label: "https" },
  { from: "alb", to: "front-api", label: null },

  { from: "front-api", to: "core", label: null },
  { from: "front-api", to: "oauth", label: null },
  { from: "front-api", to: "connectors", label: null },
  { from: "front-api", to: "temporal", label: "workflows" },
  { from: "front-api", to: "litellm", label: null },
  { from: "front-api", to: "tika", label: null },
  { from: "front-api", to: "rds-app", label: null },
  { from: "front-api", to: "redis", label: null },
  { from: "front-api", to: "s3", label: null },
  { from: "front-api", to: "firecrawl", label: "search" },
  { from: "front-api", to: "e2b", label: "sandboxes" },

  { from: "front-workers", to: "temporal", label: "activities" },
  { from: "front-workers", to: "core", label: null },
  { from: "front-workers", to: "oauth", label: null },
  { from: "front-workers", to: "connectors", label: null },
  { from: "front-workers", to: "litellm", label: null },
  { from: "front-workers", to: "web-session", label: null },
  { from: "front-workers", to: "tika", label: null },
  { from: "front-workers", to: "rds-app", label: null },
  { from: "front-workers", to: "redis", label: null },
  { from: "front-workers", to: "s3", label: "litestream" },
  { from: "front-workers", to: "e2b", label: "sandboxes" },
  { from: "front-workers", to: "zai-deepseek", label: "models" },

  { from: "connectors", to: "connectors-workers", label: "jobs" },
  { from: "connectors", to: "tika", label: null },
  { from: "connectors", to: "rds-app", label: null },
  { from: "connectors", to: "redis", label: null },
  { from: "connectors-workers", to: "rds-app", label: null },
  { from: "connectors-workers", to: "redis", label: null },

  { from: "core", to: "qdrant", label: "vectors" },
  { from: "core", to: "opensearch", label: null },
  { from: "core", to: "rds-app", label: null },
  { from: "oauth", to: "rds-app", label: null },
  { from: "oauth", to: "redis", label: null },
  { from: "temporal", to: "rds-temporal", label: "state" },
  { from: "litellm", to: "bedrock", label: null },
  { from: "web-session", to: "browserless", label: null },
  { from: "web-session", to: "egress-proxy", label: "egress" },
  { from: "e2b", to: "egress-proxy", label: "egress" },
];

export function toArchitectureEdges(): CostArchitectureEdge[] {
  return TOPOLOGY_EDGES.map((edge) => ({ ...edge }));
}

export function getTopologyNode(nodeId: string): TopologyNode | null {
  return TOPOLOGY_NODES.find((node) => node.id === nodeId) ?? null;
}
