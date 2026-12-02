import { cn } from "@uday-tt/sparkle";
import React from "react";

interface ItemRowProps {
  isSelected: boolean;
  onClick: () => void;
  onMouseMove: () => void;
  children: React.ReactNode;
}

export const ItemRow = React.forwardRef<HTMLDivElement, ItemRowProps>(
  function ItemRow({ isSelected, onClick, onMouseMove, children }, ref) {
    return (
      <div
        ref={ref}
        className={cn(
          "flex h-[46px] cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-[14.5px] transition-colors duration-150",
          isSelected
            ? "bg-selected text-highlight"
            : "text-foreground hover:bg-hover"
        )}
        onClick={onClick}
        onMouseMove={onMouseMove}
      >
        {children}
      </div>
    );
  }
);

interface ItemTitleProps {
  children: React.ReactNode;
}

export function ItemTitle({ children }: ItemTitleProps) {
  return (
    <div className="px-3 pb-1.5 pt-2.5 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
      {children}
    </div>
  );
}

interface ItemEmptyStateProps {
  children: React.ReactNode;
}

export function ItemEmptyState({ children }: ItemEmptyStateProps) {
  return (
    <div className="px-3 py-8 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

interface KeyboardHint {
  keys: string[];
  label: string;
  textSize?: "text-xs" | "text-sm" | "text-base";
}

export function KeyboardHints({ hints }: { hints: KeyboardHint[] }) {
  return (
    <div
      className={cn(
        "flex h-11 items-center gap-3.5 border-t px-3.5",
        "border-separator",
        "text-[12.5px] text-muted-foreground"
      )}
    >
      {hints.map((hint) => (
        <div key={hint.label} className="flex items-center gap-1.5">
          {hint.keys.map((key) => (
            <kbd
              key={key}
              className={cn(
                "inline-flex h-5 min-w-5 items-center justify-center rounded border px-1.5",
                "border-border-dark bg-muted-background text-muted-foreground",
                hint.textSize ?? "text-[11.5px]"
              )}
            >
              {key}
            </kbd>
          ))}
          <span>{hint.label}</span>
        </div>
      ))}
    </div>
  );
}
