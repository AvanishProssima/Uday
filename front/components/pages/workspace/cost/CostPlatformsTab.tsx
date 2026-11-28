import { CostManualEntryDialog } from "@app/components/pages/workspace/cost/CostManualEntryDialog";
import {
  formatCount,
  formatDay,
  formatRatio,
  formatUsd,
} from "@app/components/pages/workspace/cost/format";
import { MANUAL_COST_PLATFORMS } from "@app/lib/api/costs/platforms";

import type {
  CostDashboardPlatform,
  GetCostDashboardResponseBody,
} from "@app/lib/api/costs/types";
import { useWorkspace } from "@app/lib/auth/AuthContext";
import {
  useDeleteCostManualEntry,
  useSaveCostManualEntry,
} from "@app/lib/swr/cost_dashboard";
import type { CostPlatformIdType } from "@app/types/cost";
import { Button, Chip, cn, Page, ValueCard } from "@uday-tt/sparkle";
import { useMemo, useState } from "react";

interface CostPlatformsTabProps {
  dashboard: GetCostDashboardResponseBody;
  onChanged: () => void;
}

const STATUS_CHIP: Record<
  CostDashboardPlatform["status"],
  { label: string; color: "success" | "highlight" | "primary" | "warning" }
> = {
  measured: { label: "Measured", color: "success" },
  quota_only: { label: "Quota only", color: "highlight" },
  usage_only: { label: "Usage only", color: "highlight" },
  manual: { label: "Manual", color: "primary" },
  not_connected: { label: "Not connected", color: "primary" },
  error: { label: "Error", color: "warning" },
};

/** The alert thresholds the backend derives its alerts from. */
const QUOTA_WARNING_RATIO = 0.75;
const QUOTA_CRITICAL_RATIO = 0.9;

function quotaBarClass(ratio: number): string {
  if (ratio >= QUOTA_CRITICAL_RATIO) {
    return "bg-red-500";
  }
  return ratio >= QUOTA_WARNING_RATIO ? "bg-warning-500" : "bg-success-500";
}

/** Facts worth showing under a row, in words. */
function describeDetails(platform: CostDashboardPlatform): string[] {
  const details = platform.details;
  switch (platform.id) {
    case "aws":
      return [
        `Uday account ${formatUsd(
          typeof details.udayUsageMicroUsd === "number"
            ? details.udayUsageMicroUsd
            : null
        )} · other accounts ${formatUsd(
          typeof details.otherAccountsUsageMicroUsd === "number"
            ? details.otherAccountsUsageMicroUsd
            : null
        )} this period`,
      ];
    case "llm":
      return [
        `${formatCount(
          typeof details.runs === "number" ? details.runs : null
        )} model runs · ${formatCount(
          typeof details.promptTokens === "number" ? details.promptTokens : null
        )} prompt tokens this period`,
      ];
    case "firecrawl":
      return [
        `${formatCount(
          typeof details.remainingCredits === "number"
            ? details.remainingCredits
            : null
        )} credits remaining of a plan of ${formatCount(
          typeof details.planCredits === "number" ? details.planCredits : null
        )}`,
      ];
    case "e2b":
      return [
        `${formatCount(
          typeof details.runningSandboxes === "number"
            ? details.runningSandboxes
            : null
        )} running sandboxes · ${formatCount(
          typeof details.pausedSandboxes === "number"
            ? details.pausedSandboxes
            : null
        )} paused`,
      ];
    case "workos":
      return [
        `${formatCount(
          typeof details.users === "number" ? details.users : null
        )} users · ${formatCount(
          typeof details.monthlyActiveUsers === "number"
            ? details.monthlyActiveUsers
            : null
        )} monthly active`,
      ];
    default:
      return [];
  }
}

interface CostPlatformRowProps {
  platform: CostDashboardPlatform;
  days: number;
  onEditAmount: (platformId: CostPlatformIdType) => void;
}

function CostPlatformRow({
  platform,
  days,
  onEditAmount,
}: CostPlatformRowProps) {
  const status = STATUS_CHIP[platform.status];
  const quotaRatio =
    platform.quota !== null && platform.quota.limit > 0
      ? platform.quota.used / platform.quota.limit
      : null;
  const facts = describeDetails(platform);

  return (
    <li className="rounded-lg border border-border bg-background px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-2">
            <span className="heading-sm text-foreground">{platform.label}</span>
            <Chip size="mini" color={status.color} label={status.label} />
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {platform.note}
          </div>
        </div>
        <div className="flex shrink-0 items-start gap-8 text-right">
          <div>
            <div className="text-xs text-muted-foreground">
              Last {days} days
            </div>
            <div className="text-lg text-foreground">
              {formatUsd(platform.periodMicroUsd)}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">This month</div>
            <div className="text-lg text-foreground">
              {formatUsd(platform.monthMicroUsd)}
            </div>
          </div>
        </div>
      </div>

      {platform.quota !== null && (
        <div className="mt-3">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-muted-foreground">
              {formatCount(platform.quota.used)} of{" "}
              {formatCount(platform.quota.limit)} {platform.quota.unit} used
            </span>
            <span className="text-foreground">{formatRatio(quotaRatio)}</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-muted-background">
            <div
              className={cn("h-full rounded", quotaBarClass(quotaRatio ?? 0))}
              style={{ width: `${Math.min((quotaRatio ?? 0) * 100, 100)}%` }}
            />
          </div>
        </div>
      )}

      {platform.error !== null && (
        <div className="mt-2 break-words text-xs text-red-500">
          {platform.error}
        </div>
      )}

      {(facts.length > 0 || platform.asOfDay !== null) && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{facts.join(" · ")}</span>
          {platform.asOfDay !== null && (
            <span>Read on {formatDay(platform.asOfDay)}</span>
          )}
        </div>
      )}

      {platform.kind === "manual" && (
        <div className="mt-3">
          <Button
            label={
              platform.monthMicroUsd === null ? "Enter amount" : "Edit amount"
            }
            size="xs"
            variant="outline"
            onClick={() => onEditAmount(platform.id)}
          />
        </div>
      )}
    </li>
  );
}

/**
 * Every paid platform in one ledger. Each row says how its number is known,
 * so an unknown amount never reads as "free".
 */
export function CostPlatformsTab({
  dashboard,
  onChanged,
}: CostPlatformsTabProps) {
  const owner = useWorkspace();
  const { doSaveCostManualEntry } = useSaveCostManualEntry({
    workspaceId: owner.sId,
  });
  const { doDeleteCostManualEntry } = useDeleteCostManualEntry({
    workspaceId: owner.sId,
  });
  const [editingPlatformId, setEditingPlatformId] =
    useState<CostPlatformIdType | null>(null);

  const { platforms, period } = dashboard;
  const monthTotalMicroUsd = useMemo(
    () =>
      platforms.reduce(
        (total, platform) =>
          platform.countsTowardTotal
            ? total + (platform.monthMicroUsd ?? 0)
            : total,
        0
      ),
    [platforms]
  );
  const countedCount = platforms.filter(
    (platform) => platform.countsTowardTotal && platform.monthMicroUsd !== null
  ).length;
  const notCountedCount = platforms.filter(
    (platform) => platform.countsTowardTotal && platform.monthMicroUsd === null
  ).length;
  const notConnectedCount = platforms.filter(
    (platform) => platform.status === "not_connected"
  ).length;

  const editingDefinition =
    editingPlatformId === null
      ? null
      : (MANUAL_COST_PLATFORMS.find(
          (platform) => platform.id === editingPlatformId
        ) ?? null);
  const editingRow =
    editingPlatformId === null
      ? undefined
      : platforms.find((platform) => platform.id === editingPlatformId);

  return (
    <div className="flex flex-col gap-6 pb-8">
      <div className="grid grid-cols-1 gap-4 @md:grid-cols-3">
        <ValueCard
          title="This month, platforms with a number"
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {formatUsd(monthTotalMicroUsd)}
              </div>
              <div className="text-xs text-muted-foreground">
                Across {countedCount} platforms
                {notCountedCount > 0 &&
                  ` · ${notCountedCount} without an amount yet`}
              </div>
            </div>
          }
        />
        <ValueCard
          title="Model usage (not added to the total)"
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {formatUsd(
                  platforms.find((platform) => platform.id === "llm")
                    ?.monthMicroUsd ?? null
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                Tokens recorded by Uday this month. Bedrock's share is already
                inside AWS.
              </div>
            </div>
          }
        />
        <ValueCard
          title="Not connected"
          className="h-28"
          content={
            <div className="flex flex-col gap-1">
              <div className="truncate text-2xl text-foreground">
                {notConnectedCount}
              </div>
              <div className="text-xs text-muted-foreground">
                {notConnectedCount === 0
                  ? "Every platform with an API key is read."
                  : "Platforms whose API key is not configured on the server."}
              </div>
            </div>
          }
        />
      </div>

      <Page.P variant="secondary">
        “Last {period.days} days” covers {period.startDay} to {period.endDay}.
        “This month” is the calendar month so far. Platforms without a billing
        API show the amount entered here, for this month only.
      </Page.P>

      <ul className="flex flex-col gap-3">
        {platforms.map((platform) => (
          <CostPlatformRow
            key={platform.id}
            platform={platform}
            days={period.days}
            onEditAmount={setEditingPlatformId}
          />
        ))}
      </ul>

      {editingDefinition !== null && editingRow !== undefined && (
        <CostManualEntryDialog
          key={editingDefinition.id}
          platform={editingDefinition}
          month={`${period.endDay.slice(0, 7)}-01`}
          currentAmountMicroUsd={editingRow.monthMicroUsd}
          currentDetails={editingRow.details}
          onOpenChange={(open) => {
            if (!open) {
              setEditingPlatformId(null);
            }
          }}
          onSave={async (entry) => {
            const saved = await doSaveCostManualEntry(entry);
            if (saved !== null) {
              onChanged();
            }
            return saved !== null;
          }}
          onDelete={async (query) => {
            const removed = await doDeleteCostManualEntry(query);
            if (removed) {
              onChanged();
            }
            return removed;
          }}
        />
      )}
    </div>
  );
}
