import { ArrowsUpDownIcon } from "@heroicons/react/20/solid";
import type { Column } from "@tanstack/react-table";
import { IconButton } from "@uday-tt/sparkle";

interface PokeColumnSortableHeaderProps<TData> {
  column: Column<TData, unknown>;
  label: string;
}

export function PokeColumnSortableHeader<TData>({
  column,
  label,
}: PokeColumnSortableHeaderProps<TData>) {
  return (
    <div className="flex items-center space-x-2">
      <p>{label}</p>
      <IconButton
        variant="outline"
        icon={ArrowsUpDownIcon}
        onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
      />
    </div>
  );
}
