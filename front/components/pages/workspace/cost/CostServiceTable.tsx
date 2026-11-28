import {
  formatUsd,
  formatUsdSigned,
} from "@app/components/pages/workspace/cost/format";
import type { CostServiceSpend } from "@app/lib/api/costs/types";
import type { CellContext, SortingState } from "@tanstack/react-table";
import { cn, DataTable } from "@uday-tt/sparkle";
import { useMemo, useState } from "react";

interface CostServiceTableProps {
  services: CostServiceSpend[];
  currentAccountId: string | null;
  isPreviousPeriodCovered: boolean;
}

type ServiceRow = CostServiceSpend & {
  changeMicroUsd: number;
  share: number;
  // DataTable's row contract; unused for a read-only table.
  onClick?: () => void;
};

function changeColorClass(changeMicroUsd: number): string {
  // More spend is the worse direction, so an increase is the warning colour.
  if (changeMicroUsd > 0) {
    return "text-red-500";
  }
  return changeMicroUsd < 0 ? "text-success-600" : "text-muted-foreground";
}

/**
 * Gross usage per AWS service with the change against the previous period.
 * Local, client-side sorting: the list is a few dozen rows.
 */
export function CostServiceTable({
  services,
  currentAccountId,
  isPreviousPeriodCovered,
}: CostServiceTableProps) {
  const [sorting, setSorting] = useState<SortingState>([
    { id: "usageMicroUsd", desc: true },
  ]);

  const rows: ServiceRow[] = useMemo(() => {
    const largestUsageMicroUsd = services.reduce(
      (largest, service) => Math.max(largest, service.usageMicroUsd),
      1
    );
    return services.map((service) => ({
      ...service,
      changeMicroUsd: service.usageMicroUsd - service.previousUsageMicroUsd,
      share: service.usageMicroUsd / largestUsageMicroUsd,
    }));
  }, [services]);

  const columns = useMemo(
    () => [
      {
        accessorKey: "service",
        header: "AWS service",
        cell: (info: CellContext<ServiceRow, string>) => (
          <DataTable.CellContent>
            <div className="flex flex-row items-center gap-2 py-3">
              <span className="heading-xs text-foreground">
                {info.getValue()}
              </span>
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        accessorKey: "usageMicroUsd",
        header: () => <div className="w-full text-right">This period</div>,
        cell: (info: CellContext<ServiceRow, number>) => (
          <DataTable.CellContent>
            <div className="flex w-full flex-row items-center justify-end gap-3 py-3">
              <div className="hidden h-1.5 w-24 overflow-hidden rounded bg-muted-background @md:block">
                <div
                  className="h-full rounded bg-highlight-500"
                  style={{
                    width: `${Math.max(info.row.original.share * 100, 1)}%`,
                  }}
                />
              </div>
              <span className="whitespace-nowrap text-foreground">
                {formatUsd(info.getValue())}
              </span>
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        accessorKey: "previousUsageMicroUsd",
        header: () => <div className="w-full text-right">Previous period</div>,
        cell: (info: CellContext<ServiceRow, number>) => (
          <DataTable.CellContent>
            <div className="w-full whitespace-nowrap py-3 text-right text-muted-foreground">
              {isPreviousPeriodCovered ? formatUsd(info.getValue()) : "—"}
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        id: "change",
        accessorFn: (row: ServiceRow) => row.changeMicroUsd,
        header: () => <div className="w-full text-right">Change</div>,
        cell: (info: CellContext<ServiceRow, number>) => (
          <DataTable.CellContent>
            <div
              className={cn(
                "w-full whitespace-nowrap py-3 text-right",
                changeColorClass(info.getValue())
              )}
            >
              {isPreviousPeriodCovered ? formatUsdSigned(info.getValue()) : "—"}
            </div>
          </DataTable.CellContent>
        ),
      },
      {
        id: "accounts",
        header: "Accounts",
        cell: (info: CellContext<ServiceRow, string>) => (
          <DataTable.CellContent>
            <div className="whitespace-nowrap py-3 text-xs text-muted-foreground">
              {info.row.original.accounts.length <= 1 ? (
                <span>
                  {info.row.original.accounts[0]?.accountId === currentAccountId
                    ? "Uday"
                    : "Other"}
                </span>
              ) : (
                <>
                  {info.row.original.accounts.map((account) => (
                    <span key={account.accountId} className="mr-3">
                      {account.accountId === currentAccountId
                        ? "Uday"
                        : "Other"}{" "}
                      {formatUsd(account.usageMicroUsd)}
                    </span>
                  ))}
                </>
              )}
            </div>
          </DataTable.CellContent>
        ),
      },
    ],
    [currentAccountId, isPreviousPeriodCovered]
  );

  return (
    <DataTable
      data={rows}
      columns={columns}
      sorting={sorting}
      setSorting={setSorting}
      columnsBreakpoints={{ change: "md", accounts: "lg" }}
    />
  );
}
