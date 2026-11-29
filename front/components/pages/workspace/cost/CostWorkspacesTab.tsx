import {
  formatCount,
  formatRatio,
  formatUsd,
} from "@app/components/pages/workspace/cost/format";
import type {
  CostWorkspaceAttribution,
  GetCostDashboardResponseBody,
} from "@app/lib/api/costs/types";
import type { CellContext, SortingState } from "@tanstack/react-table";
import { DataTable, Page } from "@uday-tt/sparkle";
import { useMemo, useState } from "react";

interface CostWorkspacesTabProps {
  dashboard: GetCostDashboardResponseBody;
}

type WorkspaceRow = CostWorkspaceAttribution & {
  topModel: string;
  topModelMicroUsd: number | null;
  // DataTable's row contract; unused for a read-only table.
  onClick?: () => void;
};

const ZERO_MICRO_USD = 0;

/**
 * What each workspace costs: the model tokens recorded for it, plus its
 * apportioned share of shared infrastructure. The two are separate columns on
 * purpose — the first is measured, the second is an estimate.
 */
export function CostWorkspacesTab({ dashboard }: CostWorkspacesTabProps) {
  const { workspaces, period } = dashboard;
  const [sorting, setSorting] = useState<SortingState>([
    { id: "directMicroUsd", desc: true },
  ]);

  const rows: WorkspaceRow[] = useMemo(
    () =>
      workspaces.map((workspace) => ({
        ...workspace,
        topModel: workspace.models[0]?.modelId ?? "—",
        topModelMicroUsd: workspace.models[0]?.costMicroUsd ?? null,
      })),
    [workspaces]
  );

  const totalDirectMicroUsd = workspaces.reduce(
    (total, workspace) => total + workspace.directMicroUsd,
    ZERO_MICRO_USD
  );
  const totalAllocatedMicroUsd = workspaces.reduce(
    (total, workspace) =>
      total + (workspace.allocatedMicroUsd ?? ZERO_MICRO_USD),
    ZERO_MICRO_USD
  );

  const columns = useMemo(
    () => [
      {
        accessorKey: "workspaceName",
        header: "Workspace",
        cell: (info: CellContext<WorkspaceRow, string>) => (
          <DataTable.CellContent>
            <div className="py-3">
              <div className="heading-xs text-foreground">
                {info.getValue()}
              </div>
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        accessorKey: "directMicroUsd",
        header: () => <div className="w-full text-right">Model spend</div>,
        cell: (info: CellContext<WorkspaceRow, number>) => (
          <DataTable.CellContent>
            <div className="w-full whitespace-nowrap py-3 text-right text-foreground">
              {formatUsd(info.getValue())}
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        accessorKey: "allocatedMicroUsd",
        header: () => (
          <div className="w-full text-right">
            <div>Shared infrastructure</div>
            <div className="text-[10px] font-normal text-muted-foreground">
              estimated share
            </div>
          </div>
        ),
        cell: (info: CellContext<WorkspaceRow, number | null>) => (
          <DataTable.CellContent>
            <div className="w-full whitespace-nowrap py-3 text-right text-muted-foreground">
              {info.getValue() === null
                ? "—"
                : `≈ ${formatUsd(info.getValue())}`}
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        id: "shareOfModelSpend",
        accessorFn: (row: WorkspaceRow) =>
          totalDirectMicroUsd > 0
            ? row.directMicroUsd / totalDirectMicroUsd
            : null,
        header: () => (
          <div className="w-full text-right">Share of model spend</div>
        ),
        cell: (info: CellContext<WorkspaceRow, number | null>) => (
          <DataTable.CellContent>
            <div className="w-full whitespace-nowrap py-3 text-right text-muted-foreground">
              {formatRatio(info.getValue())}
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        accessorKey: "runCount",
        header: () => <div className="w-full text-right">Model runs</div>,
        cell: (info: CellContext<WorkspaceRow, number>) => (
          <DataTable.CellContent>
            <div className="w-full whitespace-nowrap py-3 text-right text-muted-foreground">
              {formatCount(info.getValue())}
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        accessorKey: "topModel",
        header: "Top model",
        cell: (info: CellContext<WorkspaceRow, string>) => (
          <DataTable.CellContent>
            <div className="py-3 text-xs">
              <span className="text-foreground">{info.getValue()}</span>
              <span className="ml-2 text-muted-foreground">
                {formatUsd(info.row.original.topModelMicroUsd)}
              </span>
            </div>
          </DataTable.CellContent>
        ),
      },
    ],
    [totalDirectMicroUsd]
  );

  return (
    <div className="flex flex-col gap-4 pb-8">
      <Page.P variant="secondary">
        Model spend is the list-price cost of the tokens recorded for each
        workspace from {period.startDay} to {period.endDay} — measured. Shared
        infrastructure is Uday's own AWS usage for the same period minus
        Bedrock, apportioned by share of model spend — an estimate, shown
        separately and never added to the measured column.
      </Page.P>
      {workspaces.length === 0 ? (
        <div className="rounded-lg border border-border p-8 text-center text-muted-foreground">
          No model usage was recorded in this period.
        </div>
      ) : (
        <>
          <DataTable
            data={rows}
            columns={columns}
            sorting={sorting}
            setSorting={setSorting}
            columnsBreakpoints={{ runCount: "md", topModel: "lg" }}
          />
          <Page.P variant="secondary">
            Totals: model spend {formatUsd(totalDirectMicroUsd)} · apportioned
            shared infrastructure {formatUsd(totalAllocatedMicroUsd)}.
            {totalAllocatedMicroUsd === 0 &&
              totalDirectMicroUsd > 0 &&
              " Shared infrastructure could not be apportioned (no AWS usage for the Uday account in this period)."}
          </Page.P>
        </>
      )}
    </div>
  );
}
