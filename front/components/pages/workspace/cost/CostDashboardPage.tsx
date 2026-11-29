import { CostAlertStrip } from "@app/components/pages/workspace/cost/CostAlertStrip";
import { CostArchitectureTab } from "@app/components/pages/workspace/cost/CostArchitectureTab";
import { CostCollectorStatus } from "@app/components/pages/workspace/cost/CostCollectorStatus";
import { CostOverviewTab } from "@app/components/pages/workspace/cost/CostOverviewTab";
import { CostPlatformsTab } from "@app/components/pages/workspace/cost/CostPlatformsTab";
import { CostWorkspacesTab } from "@app/components/pages/workspace/cost/CostWorkspacesTab";
import { formatDateTime } from "@app/components/pages/workspace/cost/format";
import { useSetPageTitle } from "@app/components/sparkle/AppLayoutContext";
import { useQueryParams } from "@app/hooks/useQueryParams";
import { useWorkspace } from "@app/lib/auth/AuthContext";
import { PRODUCT_NAME } from "@app/lib/product";
import {
  COST_DASHBOARD_PERIODS,
  type CostDashboardPeriodDays,
  useCostDashboard,
  useDeleteCostManualEntry,
  useRunCostCollector,
  useSaveCostManualEntry,
} from "@app/lib/swr/cost_dashboard";
import {
  Button,
  Chip,
  CoinsStacked01,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Page,
  RefreshCw01,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@uday-tt/sparkle";
import { useCallback, useState } from "react";

/**
 * Cost & Architecture (spec #505): the operator's view of what the platform
 * costs and what it is built from. Admin-only, and only in workspaces holding
 * the `cost_dashboard` feature flag.
 */

const COST_TABS = [
  "overview",
  "platforms",
  "architecture",
  "workspaces",
] as const;

type CostTab = (typeof COST_TABS)[number];

const COST_TAB_LABELS: Record<CostTab, string> = {
  overview: "Overview",
  platforms: "Platforms",
  architecture: "Architecture",
  workspaces: "Workspaces",
};

function isCostTab(value: string | undefined): value is CostTab {
  return (
    value !== undefined && (COST_TABS as readonly string[]).includes(value)
  );
}

/** The collection needs a moment to start before its run row exists. */
const REFRESH_AFTER_START_MS = 2_000;

export function CostDashboardPage() {
  const owner = useWorkspace();
  useSetPageTitle(`${PRODUCT_NAME} - Cost & Architecture`);

  const { tab } = useQueryParams(["tab"]);
  const activeTab: CostTab = isCostTab(tab.value) ? tab.value : "overview";
  const [days, setDays] = useState<CostDashboardPeriodDays>(30);
  const [isStarting, setIsStarting] = useState(false);

  const { dashboard, mutateDashboard, isDashboardLoading, isDashboardError } =
    useCostDashboard({ workspaceId: owner.sId, days, disabled: !owner.sId });
  const { doRunCostCollector } = useRunCostCollector({
    workspaceId: owner.sId,
  });
  const { doSaveCostManualEntry } = useSaveCostManualEntry({
    workspaceId: owner.sId,
  });
  const { doDeleteCostManualEntry } = useDeleteCostManualEntry({
    workspaceId: owner.sId,
  });

  const handleRunNow = useCallback(async () => {
    setIsStarting(true);
    const started = await doRunCostCollector();
    setIsStarting(false);
    if (started) {
      window.setTimeout(() => {
        void mutateDashboard();
      }, REFRESH_AFTER_START_MS);
    }
  }, [doRunCostCollector, mutateDashboard]);

  const latestRun = dashboard?.collector.latestRun ?? null;
  const isCollecting = isStarting || latestRun?.status === "running";

  let body;
  if (isDashboardLoading) {
    body = (
      <div className="flex justify-center p-12">
        <Spinner size="lg" />
      </div>
    );
  } else if (isDashboardError || dashboard === null) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border p-8">
        <span className="text-muted-foreground">
          The dashboard could not be loaded.
        </span>
        <Button
          label="Try again"
          variant="outline"
          size="sm"
          onClick={() => {
            void mutateDashboard();
          }}
        />
      </div>
    );
  } else if (latestRun === null) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border p-10">
        <span className="heading-sm text-foreground">
          No data collected yet
        </span>
        <span className="max-w-md text-center text-muted-foreground">
          The collector reads AWS costs, the deployed services and third-party
          usage. It runs daily from now on; run it once now to populate the
          dashboard.
        </span>
        <Button
          label="Collect data"
          variant="primary"
          icon={RefreshCw01}
          isLoading={isCollecting}
          onClick={handleRunNow}
        />
      </div>
    );
  } else {
    body = (
      <>
        <CostAlertStrip alerts={dashboard.alerts} />
        <Tabs value={activeTab} onValueChange={(value) => tab.setParam(value)}>
          <TabsList className="mb-6">
            {COST_TABS.map((costTab) => (
              <TabsTrigger
                key={costTab}
                value={costTab}
                label={COST_TAB_LABELS[costTab]}
              />
            ))}
          </TabsList>
          <TabsContent value="overview">
            <div className="mt-6">
              <CostOverviewTab dashboard={dashboard} />
            </div>
          </TabsContent>
          <TabsContent value="platforms">
            <div className="mt-6">
              <CostPlatformsTab
                dashboard={dashboard}
                onChanged={() => {
                  void mutateDashboard();
                }}
                onSaveManualEntry={async (entry) => {
                  const saved = await doSaveCostManualEntry(entry);
                  if (saved !== null) {
                    void mutateDashboard();
                  }
                  return saved !== null;
                }}
                onDeleteManualEntry={async (query) => {
                  const removed = await doDeleteCostManualEntry(query);
                  if (removed) {
                    void mutateDashboard();
                  }
                  return removed;
                }}
              />
            </div>
          </TabsContent>
          <TabsContent value="architecture">
            <div className="mt-6">
              <CostArchitectureTab dashboard={dashboard} />
            </div>
          </TabsContent>
          <TabsContent value="workspaces">
            <div className="mt-6">
              <CostWorkspacesTab dashboard={dashboard} />
            </div>
          </TabsContent>
        </Tabs>
        <CostCollectorStatus
          latestRun={latestRun}
          isStale={dashboard.collector.isStale}
        />
      </>
    );
  }

  return (
    <Page.Vertical align="stretch" gap="xl">
      <Page.Header
        icon={CoinsStacked01}
        title={
          <div className="flex w-full flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <Page.H variant="h3">Cost &amp; Architecture</Page.H>
              {latestRun !== null && (
                <span className="text-xs text-muted-foreground">
                  Last collection: {formatDateTime(latestRun.startedAt)}
                  {dashboard?.collector.isStale === true && (
                    <Chip
                      className="ml-2"
                      color="warning"
                      size="mini"
                      label="Data may be stale"
                    />
                  )}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    label={`${days} days`}
                    size="xs"
                    variant="outline"
                    isSelect
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {COST_DASHBOARD_PERIODS.map((period) => (
                    <DropdownMenuItem
                      key={period}
                      label={`${period} days`}
                      onClick={() => setDays(period)}
                    />
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                label={isCollecting ? "Collecting…" : "Run now"}
                size="xs"
                variant="outline"
                icon={RefreshCw01}
                isLoading={isCollecting}
                tooltip="Collect cost and inventory data now"
                onClick={handleRunNow}
              />
            </div>
          </div>
        }
        description="What the platform costs, per account and service, and what it is built from."
      />
      {body}
    </Page.Vertical>
  );
}
