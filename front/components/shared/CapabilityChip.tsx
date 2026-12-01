import { cn, Icon, Tooltip, XClose } from "@uday-tt/sparkle";
import type { ComponentType } from "react";

interface CapabilityChipProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  description?: string | null;
  onClick?: () => void;
  onRemove?: () => void;
}

export function CapabilityChip({
  icon,
  label,
  description,
  onClick,
  onRemove,
}: CapabilityChipProps) {
  const isInteractive = Boolean(onClick);
  const chip = (
    <div
      role={isInteractive ? "button" : undefined}
      tabIndex={isInteractive ? 0 : undefined}
      data-cap-chip=""
      onClick={onClick}
      onKeyDown={(e) => {
        if (!onClick || e.target !== e.currentTarget) {
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn(
        "inline-flex h-[34px] items-center gap-2 rounded-[9px] border border-border-dark bg-panel-background px-2.5 text-sm font-medium text-foreground shadow-xs",
        isInteractive &&
          "max-w-full cursor-pointer transition-colors hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      )}
    >
      <Icon
        visual={icon}
        size="xs"
        className="shrink-0 text-muted-foreground"
      />
      <span className="truncate">{label}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-muted-background hover:text-foreground"
        >
          <Icon visual={XClose} size="xs" />
        </button>
      )}
    </div>
  );

  if (!description) {
    return chip;
  }

  return <Tooltip tooltipTriggerAsChild label={description} trigger={chip} />;
}
