import config from "@app/lib/api/config";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type { opensearchtypes as estypes } from "@opensearch-project/opensearch";
import { Client, errors as esErrors } from "@opensearch-project/opensearch";
import moment from "moment-timezone";

let esClient: Client | null = null;

export const ANALYTICS_ALIAS_NAME = "front.agent_message_analytics";
export const USER_SEARCH_ALIAS_NAME = "front.user_search";
export const AGENT_DOCUMENT_OUTPUTS_ALIAS_NAME = "front.agent_document_outputs";
export const CONVERSATION_SEARCH_ALIAS_NAME = "front.conversation_search";

/**
 * Mapping of index names to their directory locations.
 * This allows different features to organize their indices in feature-specific directories.
 *
 * `conversation_search` is intentionally absent: its app read/write paths were
 * removed (see front/scripts/delete_conversation_search_es.ts) and it has no
 * index-definition files. The CONVERSATION_SEARCH_ALIAS_NAME constant is kept
 * for the deletion/cleanup script only.
 */
export const INDEX_DIRECTORIES: Record<string, string> = {
  agent_document_outputs: "lib/analytics/indices",
  agent_message_analytics: "lib/analytics/indices",
  user_search: "lib/user_search/indices",
};

export interface ElasticsearchBaseDocument {
  workspace_id: string;

  [key: string]: unknown;
}

type ElasticSearchErrorType =
  | "connection_error"
  | "query_error"
  | "unknown_error";

export class ElasticsearchError extends Error {
  type: ElasticSearchErrorType;
  statusCode?: number;

  constructor(
    type: ElasticSearchErrorType,
    message: string,
    statusCode?: number
  ) {
    super(message);
    this.name = "ElasticsearchError";
    this.type = type;
    this.statusCode = statusCode;
  }
}

// Flat search-params shape (what the ES 8 SearchRequest looked like and what
// every internal caller builds). The OpenSearch client's generated
// SearchRequest nests everything under `body` and types `sort` as
// `string | string[]` (narrower than the sort containers the server accepts),
// so esSearch owns the flat-to-nested translation below.
type SearchParams = {
  index: string;
  query?: estypes.QueryDslQueryContainer;
  aggregations?: Record<string, estypes.AggregationsAggregationContainer>;
  size?: number;
  from?: number;
  sort?: estypes.SearchSort;
  search_after?: estypes.SearchSortResults;
};

function hasProp<K extends string>(
  obj: unknown,
  key: K
): obj is Record<K, unknown> {
  return typeof obj === "object" && obj !== null && key in obj;
}

function extractErrorReason(err: esErrors.ResponseError): string {
  const body = err.meta?.body;
  if (hasProp(body, "error") && typeof body.error === "object" && body.error) {
    const e = body.error as unknown;
    if (hasProp(e, "reason") && typeof e.reason !== "undefined") {
      return String(e.reason);
    }
  }
  return err.message;
}

function toElasticsearchError(err: unknown): ElasticsearchError {
  if (err instanceof esErrors.ResponseError) {
    const statusCode = err.statusCode ?? undefined;
    const reason = extractErrorReason(err);
    return new ElasticsearchError("query_error", reason, statusCode);
  }
  if (err instanceof esErrors.ConnectionError) {
    return new ElasticsearchError(
      "connection_error",
      "Failed to connect to Elasticsearch"
    );
  }
  return new ElasticsearchError("unknown_error", normalizeError(err).message);
}

export async function withEs<T>(
  fn: (client: Client) => Promise<T>
): Promise<Result<T, ElasticsearchError>> {
  const client = await getClient();
  try {
    const res = await fn(client);
    return new Ok(res);
  } catch (err) {
    return new Err(toElasticsearchError(err));
  }
}

export async function getClient(): Promise<Client> {
  if (esClient) {
    return esClient;
  }

  const { url, username, password } = config.getElasticsearchConfig();
  // OpenSearch client (7.10 lineage): the TLS options live under `ssl`
  // (the ES 8 client's `tls` key does not exist here), and there is no
  // ES-8-style product header check, so it talks to OpenSearch domains.
  // rejectUnauthorized:false is pre-existing parity with the ES client (the
  // old code did the same) — D2 hardening: verify the domain's cert once a
  // CA bundle (or the AWS-managed cert chain) is wired into the task env.
  esClient = new Client({
    node: url,
    auth: { username, password },
    ssl: { rejectUnauthorized: false },
  });

  // Wait for the client to be ready.
  await esClient.ping();

  return esClient;
}

/**
 * Search response shape consumed across the app: the OpenSearch client's
 * SearchResponse only carries one generic (its aggregations field is a fixed
 * union), while the app types aggregations per-call-site via TAggregations.
 * This wrapper restores the second generic the ES 8 response type had, so
 * downstream consumers keep their typed `aggregations` access unchanged.
 */
export interface EsSearchResponse<
  TDocument,
  TAggregations = Record<string, estypes.AggregationsAggregate>,
> extends Omit<estypes.SearchResponse<TDocument>, "aggregations"> {
  aggregations?: TAggregations;
}

async function esSearch<
  TDocument extends ElasticsearchBaseDocument,
  TAggregations = unknown,
>(
  params: SearchParams
): Promise<
  Result<EsSearchResponse<TDocument, TAggregations>, ElasticsearchError>
> {
  // The OpenSearch client nests the query body (`body:`) rather than
  // accepting ES-8-style flat search params, and returns an ApiResponse
  // envelope — unwrap `.body` so consumers keep the ES-8 response shape.
  // TResponse is the client's own response-shape generic: feeding it our
  // EsSearchResponse types `body` directly (no cast — GEN4).
  const { index, ...body } = params;
  return withEs(async (client) => {
    const response = await client.search<
      EsSearchResponse<TDocument, TAggregations>
    >({ index, body });
    return response.body;
  });
}

export function bucketsToArray<TBucket>(
  buckets?: estypes.AggregationsMultiBucketAggregate<TBucket>["buckets"]
): TBucket[] {
  if (!buckets) {
    return [];
  }
  return Array.isArray(buckets) ? buckets : Object.values(buckets);
}

export function formatUTCDateFromMillis(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDateFromMillis(ms: number, timezone: string): string {
  return moment.tz(ms, timezone).format("YYYY-MM-DD");
}

/**
 * Ensures at most N groups by keeping top N-1 groups and aggregating the rest into "Others".
 * If there are N groups or less, returns them as is. Otherwise aggregates the last ones
 * to make one single group.
 * The input must already be sorted by the desired criteria.
 *
 * @param groups - Array of groups with parsed points, already sorted by priority (e.g., by total cost)
 * @param max - Maximum number of groups to return (default: 5)
 * @param valueKey - Key of the numeric value to aggregate (e.g., "costMicroUsd")
 * @returns Array with at most N groups (top N-1 + optional "others" group)
 */
export function ensureAtMostNGroups<
  T extends { timestamp: number; [key: string]: number },
>(
  groups: Array<{ groupKey: string; points: T[] }>,
  max: number = 5,
  valueKey: keyof T
): Array<{ groupKey: string; points: T[] }> {
  if (groups.length <= max) {
    return groups;
  }
  // Keep top N-1 groups, last groups will be aggregated into "Others".
  const topGroups = groups.slice(0, max - 1);
  const otherGroups = groups.slice(max - 1);

  // If no groups beyond max, return as-is
  if (otherGroups.length === 0) {
    return topGroups;
  }

  // Aggregate all "other" groups into a single entry
  const aggregatedByTimestamp: Record<number, number> = {};

  // We have to compute the sum across all "other" groups for each timestamp. This
  // requires checking each point in all groups, leading to O(n^2) in the worst case,
  // but since typical numbers of groups and points are small, this is acceptable here.
  for (const { points } of otherGroups) {
    for (const point of points) {
      const value = point[valueKey] as number;
      aggregatedByTimestamp[point.timestamp] =
        (aggregatedByTimestamp[point.timestamp] || 0) + value;
    }
  }

  // Convert to sorted array matching the parsedPoints structure
  const aggregatedParsedPoints = Object.keys(aggregatedByTimestamp)
    .map(Number)
    .sort((a, b) => a - b)
    .map((timestamp) => ({
      timestamp,
      [valueKey]: aggregatedByTimestamp[timestamp],
    })) as T[];

  return [
    ...topGroups,
    {
      groupKey: "others",
      points: aggregatedParsedPoints,
    },
  ];
}

/**
 * High-level analytics-specific interface.
 * This interface enforces proper usage and makes it harder to accidentally
 * query other Elasticsearch indexes from the front service.
 */
export async function searchAnalytics<
  TDocument extends ElasticsearchBaseDocument | never,
  TAggregations = unknown,
>(
  query: estypes.QueryDslQueryContainer,
  options?: {
    aggregations?: Record<string, estypes.AggregationsAggregationContainer>;
    size?: number;
    from?: number;
    sort?: estypes.SearchSort;
    search_after?: estypes.SearchSortResults;
  }
): Promise<
  Result<EsSearchResponse<TDocument, TAggregations>, ElasticsearchError>
> {
  return esSearch<TDocument, TAggregations>({
    index: ANALYTICS_ALIAS_NAME,
    query,
    aggregations: options?.aggregations,
    size: options?.size,
    from: options?.from,
    sort: options?.sort,
    search_after: options?.search_after,
  });
}
