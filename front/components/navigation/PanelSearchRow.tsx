import { useCommandPalette } from "@app/components/command_palette/CommandPaletteContext";
import { useIsMac } from "@app/hooks/useKeyboardShortcutLabel";
import { Icon, SearchMd } from "@uday-tt/sparkle";

/**
 * Panel-top chrome per the approved design: a ⌘K search row that opens the
 * command palette. Desktop only — the mobile sheet keeps its own pattern.
 * The kbd hint chips at the right edge show the platform's modifier
 * ("⌘" on Mac, "Ctrl" elsewhere).
 */
export function PanelSearchRow() {
  const { open } = useCommandPalette();
  const isMac = useIsMac();
  const kbdKeys = isMac ? ["⌘", "K"] : ["Ctrl", "K"];
  return (
    <button
      type="button"
      onClick={open}
      className="flex h-[38px] w-full items-center gap-2 rounded-[10px] border border-border-dark bg-panel-background px-3 text-sm text-muted-foreground shadow-sm transition-colors hover:border-highlight-400"
    >
      <Icon visual={SearchMd} size="sm" className="text-faint" />
      <span className="grow text-left">Search</span>
      {kbdKeys.map((key) => (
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
