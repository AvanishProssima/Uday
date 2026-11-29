import type { CostAlert } from "@app/lib/api/costs/types";
import { cn } from "@uday-tt/sparkle";

interface CostAlertStripProps {
  alerts: CostAlert[];
}

const SEVERITY_DOT_CLASS: Record<CostAlert["severity"], string> = {
  critical: "bg-red-500",
  warning: "bg-warning-500",
  info: "bg-highlight-500",
};

/**
 * The dashboard's alerts, most severe first. They are derived from the latest
 * data on every read, so what is shown is always current.
 */
export function CostAlertStrip({ alerts }: CostAlertStripProps) {
  if (alerts.length === 0) {
    return null;
  }

  return (
    <ul className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
      {alerts.map((alert) => (
        <li
          key={alert.id}
          className="flex items-start gap-3 rounded-lg border border-border bg-background px-3 py-2"
        >
          <span
            className={cn(
              "mt-1.5 h-2 w-2 shrink-0 rounded-full",
              SEVERITY_DOT_CLASS[alert.severity]
            )}
          />
          <div className="min-w-0">
            <div className="heading-xs text-foreground">{alert.title}</div>
            <div className="text-xs text-muted-foreground">{alert.detail}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
