import { describeNodeCost } from "@app/components/pages/workspace/cost/CostArchitectureMap";
import type {
  CostArchitecture,
  CostArchitectureNode,
  CostArchitectureState,
} from "@app/lib/api/costs/types";
import { Chip, IconButton, XClose } from "@uday-tt/sparkle";

interface CostNodeInspectorProps {
  node: CostArchitectureNode;
  architecture: CostArchitecture;
  onSelectNodeId: (nodeId: string | null) => void;
}

const STATE_CHIP: Record<
  CostArchitectureState,
  { label: string; color: "success" | "warning" | "primary" }
> = {
  healthy: { label: "Healthy", color: "success" },
  warning: { label: "Warning", color: "warning" },
  critical: { label: "Critical", color: "warning" },
  inactive: { label: "Not running", color: "primary" },
  unknown: { label: "No signal", color: "primary" },
};

interface DetailRowProps {
  label: string;
  value: string;
}

function DetailRow({ label, value }: DetailRowProps) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right text-foreground">
        {value}
      </span>
    </div>
  );
}

function sizeLabel(node: CostArchitectureNode): string {
  const ecs = node.ecs;
  if (ecs === null) {
    return "";
  }
  return `${ecs.cpuUnits / 1024} vCPU · ${ecs.memoryMb} MB${
    ecs.cpuArchitecture === null ? "" : ` · ${ecs.cpuArchitecture}`
  }`;
}

/** Everything known about one node of the architecture map. */
export function CostNodeInspector({
  node,
  architecture,
  onSelectNodeId,
}: CostNodeInspectorProps) {
  const state = STATE_CHIP[node.state];
  const neighbours = architecture.edges
    .filter((edge) => edge.from === node.id || edge.to === node.id)
    .map((edge) => (edge.from === node.id ? edge.to : edge.from));
  const uniqueNeighbours = [...new Set(neighbours)];

  return (
    <section className="relative rounded-lg border border-border bg-background p-4">
      <div className="absolute right-2 top-2">
        <IconButton
          icon={XClose}
          variant="ghost"
          size="xs"
          tooltip="Close"
          onClick={() => onSelectNodeId(null)}
        />
      </div>
      <div className="flex flex-col gap-1 pr-8">
        <h3 className="heading-sm text-foreground">{node.label}</h3>
        {node.sublabel !== null && (
          <div className="text-xs text-muted-foreground">{node.sublabel}</div>
        )}
        <div>
          <Chip size="xs" color={state.color} label={state.label} />
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{node.description}</p>

      <div className="mt-3 divide-y divide-border">
        <DetailRow label="Spend this period" value={describeNodeCost(node)} />
        {node.stateDetail !== null && (
          <DetailRow label="State" value={node.stateDetail} />
        )}
        {node.ecs !== null && (
          <>
            <DetailRow
              label="Tasks"
              value={`${node.ecs.runningCount} running of ${node.ecs.desiredCount} desired${
                node.ecs.pendingCount > 0
                  ? ` · ${node.ecs.pendingCount} starting`
                  : ""
              }`}
            />
            <DetailRow
              label="Task definition"
              value={node.ecs.taskDefinition}
            />
            <DetailRow label="Size" value={sizeLabel(node)} />
            <DetailRow label="Cluster" value={node.ecs.cluster} />
          </>
        )}
      </div>

      {node.alarms.length > 0 && (
        <div className="mt-3">
          <div className="heading-xs text-foreground">Alarms</div>
          <ul className="mt-1 flex flex-col gap-1">
            {node.alarms.map((alarm) => (
              <li
                key={alarm.alarmName}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="min-w-0 break-words text-muted-foreground">
                  {alarm.alarmName}
                </span>
                <span
                  className={
                    alarm.state === "ALARM"
                      ? "shrink-0 text-red-500"
                      : "shrink-0 text-muted-foreground"
                  }
                >
                  {alarm.state === "INSUFFICIENT_DATA"
                    ? "No data"
                    : alarm.state}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {uniqueNeighbours.length > 0 && (
        <div className="mt-3">
          <div className="heading-xs text-foreground">Connected to</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {uniqueNeighbours.map((neighbourId) => {
              const neighbour = architecture.nodes.find(
                (candidate) => candidate.id === neighbourId
              );
              if (neighbour === undefined) {
                return null;
              }
              return (
                <Chip
                  key={neighbourId}
                  size="xs"
                  color="primary"
                  label={neighbour.label}
                  onClick={() => onSelectNodeId(neighbourId)}
                />
              );
            })}
          </div>
        </div>
      )}

      {node.consolePath !== null && (
        <a
          href={node.consolePath}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-block text-xs text-highlight-600 underline-offset-2 hover:underline"
        >
          Open in the AWS console
        </a>
      )}
    </section>
  );
}
