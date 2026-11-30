import { useCommandPalette } from "@app/components/command_palette/CommandPaletteContext";
import { Icon, SearchMd } from "@uday-tt/sparkle";

// The kbd hint chips ("⌘" "K") shown at the right edge of the row.
const KBD_KEYS = ["⌘", "K"];

/**
 * Panel-top chrome per the approved design: a ⌘K search row that opens the
 * command palette. Desktop only — the mobile sheet keeps its own pattern.
 */
export function PanelSearchRow() {
  const { open } = useCommandPalette();
  return (
    <button
      type="button"
      onClick={open}
      className="flex h-[38px] w-full items-center gap-2 rounded-[10px] border border-border-dark bg-panel-background px-3 text-sm text-muted-foreground shadow-sm transition-colors hover:border-highlight-400"
    >
      <Icon visual={SearchMd} size="sm" className="text-faint" />
      <span className="grow text-left">Search</span>
      {KBD_KEYS.map((key) => (
        <span
          key={key}
          aria-hidden="true"
          className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-border-dark bg-muted-background px-1 font-mono text-[10.5px] leading-none text-muted-foreground"
        >
          {key}
        </span>
      ))}
    </button>
  );
}
