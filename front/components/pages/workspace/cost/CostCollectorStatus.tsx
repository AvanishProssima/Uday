import {
  formatDateTime,
  formatDurationMs,
  formatTimeAgo,
} from "@app/components/pages/workspace/cost/format";
import type { CostDashboardRun } from "@app/lib/api/costs/types";
import type { CostCollectionSourceResultType } from "@app/types/cost";
import { Chip, cn } from "@uday-tt/sparkle";

interface CostCollectorStatusProps {
  latestRun: CostDashboardRun;
  isStale: boolean;
}

const SOURCE_LABELS: Record<string, string> = {
  account_identity: "Account identity",
  cost_explorer: "Cost Explorer",
  ecs_inventory: "ECS inventory",
  alarms: "CloudWatch alarms",
  budget: "AWS budget",
  firecrawl: "Firecrawl",
  browserless: "Browserless",
  e2b: "E2B",
  workos: "WorkOS",
};

function sourceLabel(sourceId: string): string {
  // A source the client does not know yet still gets a readable row.
  return SOURCE_LABELS[sourceId] ?? sourceId;
}

const RUN_STATUS_PROPS: Record<
  CostDashboardRun["status"],
  { label: string; color: "success" | "warning" | "primary" }
> = {
  success: { label: "All sources OK", color: "success" },
  partial: { label: "Some sources failed", color: "warning" },
  failed: { label: "Failed", color: "warning" },
  running: { label: "Collecting", color: "primary" },
};

const SOURCE_DOT_CLASS: Record<
  CostCollectionSourceResultType["status"],
  string
> = {
  success: "bg-success-500",
  not_configured: "bg-muted-foreground",
  error: "bg-red-500",
};

/**
 * How fresh the data is and whether each source succeeded on the last run. A
 * failed source is shown here by name rather than leaving a silent gap.
 */
export function CostCollectorStatus({
  latestRun,
  isStale,
}: CostCollectorStatusProps) {
  const status = RUN_STATUS_PROPS[latestRun.status];
  const durationMs =
    latestRun.finishedAt === null
      ? null
      : new Date(latestRun.finishedAt).getTime() -
        new Date(latestRun.startedAt).getTime();

  return (
    <section className="rounded-lg border border-border bg-background p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="heading-sm text-foreground">Data collection</h3>
        <Chip
          size="xs"
          color={status.color}
          isBusy={latestRun.status === "running"}
          label={status.label}
        />
        {isStale && latestRun.status !== "running" && (
          <Chip size="xs" color="warning" label="More than 30 hours old" />
        )}
        <span className="text-xs text-muted-foreground">
          {latestRun.trigger === "schedule" ? "Scheduled" : "Started manually"}{" "}
          · {formatTimeAgo(latestRun.startedAt)} (
          {formatDateTime(latestRun.startedAt)}
          {durationMs === null ? "" : `, took ${formatDurationMs(durationMs)}`})
        </span>
      </div>
      <ul className="mt-3 grid grid-cols-1 gap-x-8 gap-y-1.5 @lg:grid-cols-2">
        {latestRun.sources.map((source) => (
          <li key={source.id} className="flex items-start gap-2 text-xs">
            <span
              className={cn(
                "mt-1 h-1.5 w-1.5 shrink-0 rounded-full",
                SOURCE_DOT_CLASS[source.status] ?? "bg-muted-foreground"
              )}
            />
            <span className="min-w-0">
              <span className="text-foreground">{sourceLabel(source.id)}</span>
              <span className="text-muted-foreground">
                {" "}
                ·{" "}
                {source.status === "not_configured"
                  ? "not connected"
                  : formatDurationMs(source.durationMs)}
                {typeof source.summary?.facts === "number" &&
                  ` · ${source.summary.facts} cost rows`}
                {typeof source.summary?.requests === "number" &&
                  ` · ${source.summary.requests} Cost Explorer request${
                    source.summary.requests === 1 ? "" : "s"
                  }`}
                {typeof source.summary?.services === "number" &&
                  ` · ${source.summary.services} services`}
                {typeof source.summary?.alarms === "number" &&
                  ` · ${source.summary.alarms} alarms`}
              </span>
              {source.error !== undefined && (
                <span className="block break-words text-red-500">
                  {source.error}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
