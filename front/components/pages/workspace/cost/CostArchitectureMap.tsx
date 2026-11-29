import {
  formatUsd,
  formatUsdCompact,
} from "@app/components/pages/workspace/cost/format";
import type {
  CostArchitecture,
  CostArchitectureNode,
  CostArchitectureState,
} from "@app/lib/api/costs/types";
import { assertNever } from "@app/types/shared/utils/assert_never";
import { cn } from "@uday-tt/sparkle";
import { useMemo } from "react";

interface CostArchitectureMapProps {
  architecture: CostArchitecture;
  overlay: CostArchitectureOverlay;
  selectedNodeId: string | null;
  onSelectNodeId: (nodeId: string | null) => void;
  zoom: number;
}

export type CostArchitectureOverlay = "cost" | "health";

// The grid the backend topology places nodes on.
const CELL_WIDTH = 236;
const CELL_HEIGHT = 96;
const NODE_WIDTH = 216;
const NODE_HEIGHT = 76;
const MARGIN = 24;
const ZONE_PADDING = 14;
const ZONE_LABEL_HEIGHT = 24;
// Edges sharing a node's side are this far apart.
const ANCHOR_SPACING = 14;

const STATE_DOT_CLASS: Record<CostArchitectureState, string> = {
  healthy: "fill-success-500",
  warning: "fill-warning-500",
  critical: "fill-red-500",
  inactive: "fill-faint",
  unknown: "fill-faint",
};

const STATE_BORDER_CLASS: Record<CostArchitectureState, string> = {
  healthy: "stroke-success-500",
  warning: "stroke-warning-500",
  critical: "stroke-red-500",
  inactive: "stroke-border-dark",
  unknown: "stroke-border-dark",
};

const STATE_LABEL: Record<CostArchitectureState, string> = {
  healthy: "Healthy",
  warning: "Warning",
  critical: "Critical",
  inactive: "Not running",
  unknown: "No signal",
};

/** Four cost tiers by share of the most expensive node, lightest first. */
const COST_TIER_BORDER_CLASS = [
  "stroke-border-dark",
  "stroke-info-500",
  "stroke-highlight-500",
  "stroke-highlight-700",
];

type NodeSide = "left" | "right" | "top" | "bottom";
type EdgeDirection = "right" | "left" | "down";

interface Point {
  x: number;
  y: number;
}

interface EdgeGeometry {
  key: string;
  from: string;
  to: string;
  path: string;
}

function truncateText(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

function nodeOrigin(node: CostArchitectureNode): Point {
  return {
    x: MARGIN + node.column * CELL_WIDTH,
    y: MARGIN + node.row * CELL_HEIGHT,
  };
}

/**
 * Where an edge leaves (or reaches) a node. Edges sharing a side are spread
 * along it so they do not draw on top of each other.
 */
function anchorOf(
  node: CostArchitectureNode,
  side: NodeSide,
  index: number,
  count: number
): Point {
  const origin = nodeOrigin(node);
  const offset = (index - (count - 1) / 2) * ANCHOR_SPACING;
  switch (side) {
    case "left":
      return { x: origin.x, y: origin.y + NODE_HEIGHT / 2 + offset };
    case "right":
      return {
        x: origin.x + NODE_WIDTH,
        y: origin.y + NODE_HEIGHT / 2 + offset,
      };
    case "top":
      return { x: origin.x + NODE_WIDTH / 2 + offset, y: origin.y };
    case "bottom":
      return {
        x: origin.x + NODE_WIDTH / 2 + offset,
        y: origin.y + NODE_HEIGHT,
      };
    default:
      return assertNever(side);
  }
}

function edgePath(from: Point, to: Point, direction: EdgeDirection): string {
  if (direction === "down") {
    const middleY = (from.y + to.y) / 2;
    return `M ${from.x} ${from.y} C ${from.x} ${middleY}, ${to.x} ${middleY}, ${to.x} ${to.y}`;
  }
  const bend = Math.max(Math.abs(to.x - from.x) / 2, 28);
  const fromBendX = direction === "right" ? from.x + bend : from.x - bend;
  const toBendX = direction === "right" ? to.x - bend : to.x + bend;
  return `M ${from.x} ${from.y} C ${fromBendX} ${from.y}, ${toBendX} ${to.y}, ${to.x} ${to.y}`;
}

function sidesOfEdge(
  from: CostArchitectureNode,
  to: CostArchitectureNode
): { fromSide: NodeSide; toSide: NodeSide; direction: EdgeDirection } {
  if (to.column > from.column) {
    return { fromSide: "right", toSide: "left", direction: "right" };
  }
  if (to.column < from.column) {
    return { fromSide: "left", toSide: "right", direction: "left" };
  }
  return { fromSide: "bottom", toSide: "top", direction: "down" };
}

function buildEdgeGeometry(architecture: CostArchitecture): EdgeGeometry[] {
  const nodeById = new Map(
    architecture.nodes.map((node) => [node.id, node] as const)
  );
  const resolved = architecture.edges.flatMap((edge) => {
    const from = nodeById.get(edge.from);
    const to = nodeById.get(edge.to);
    // An edge naming a node the payload does not carry is skipped, not drawn.
    return from !== undefined && to !== undefined
      ? [{ edge, from, to, sides: sidesOfEdge(from, to) }]
      : [];
  });

  // How many edges use each (node, side), so each can be placed along it.
  const countBySide = new Map<string, number>();
  for (const { edge, sides } of resolved) {
    for (const key of [
      `${edge.from}:${sides.fromSide}`,
      `${edge.to}:${sides.toSide}`,
    ]) {
      countBySide.set(key, (countBySide.get(key) ?? 0) + 1);
    }
  }
  const indexBySide = new Map<string, number>();
  const nextIndex = (key: string): number => {
    const index = indexBySide.get(key) ?? 0;
    indexBySide.set(key, index + 1);
    return index;
  };

  return resolved.map(({ edge, from, to, sides }) => {
    const fromKey = `${edge.from}:${sides.fromSide}`;
    const toKey = `${edge.to}:${sides.toSide}`;
    return {
      key: `${edge.from}->${edge.to}`,
      from: edge.from,
      to: edge.to,
      path: edgePath(
        anchorOf(
          from,
          sides.fromSide,
          nextIndex(fromKey),
          countBySide.get(fromKey) ?? 1
        ),
        anchorOf(
          to,
          sides.toSide,
          nextIndex(toKey),
          countBySide.get(toKey) ?? 1
        ),
        sides.direction
      ),
    };
  });
}

/** One node's cost as a single line: `$12.34` or `≈ $5.00 (apportioned)`. */
export function describeNodeCost(node: CostArchitectureNode): string {
  if (node.usageMicroUsd === null) {
    return "No spend mapped to this node";
  }
  return node.isEstimatedCost
    ? `≈ ${formatUsd(node.usageMicroUsd)} (apportioned, not measured)`
    : formatUsd(node.usageMicroUsd);
}

/**
 * The platform as a map: zones, nodes and the dependencies between them.
 * Plain SVG on the grid the backend topology declares, so the layout is
 * stable; scrolling pans and zoom is a plain scale.
 */
export function CostArchitectureMap({
  architecture,
  overlay,
  selectedNodeId,
  onSelectNodeId,
  zoom,
}: CostArchitectureMapProps) {
  const edgeGeometry = useMemo(
    () => buildEdgeGeometry(architecture),
    [architecture]
  );
  const maxUsageMicroUsd = useMemo(
    () =>
      architecture.nodes.reduce(
        (largest, node) => Math.max(largest, node.usageMicroUsd ?? 0),
        0
      ),
    [architecture.nodes]
  );
  const columnCount =
    architecture.nodes.reduce(
      (largest, node) => Math.max(largest, node.column),
      0
    ) + 1;
  const rowCount =
    architecture.nodes.reduce(
      (largest, node) => Math.max(largest, node.row),
      0
    ) + 1;
  const width =
    MARGIN * 2 + (columnCount - 1) * CELL_WIDTH + NODE_WIDTH + ZONE_PADDING * 2;
  const height =
    MARGIN * 2 +
    (rowCount - 1) * CELL_HEIGHT +
    NODE_HEIGHT +
    ZONE_LABEL_HEIGHT +
    ZONE_PADDING * 2;

  const isHighlightedEdge = (edge: { from: string; to: string }): boolean =>
    selectedNodeId !== null &&
    (edge.from === selectedNodeId || edge.to === selectedNodeId);

  return (
    <div className="overflow-auto rounded-lg border border-border bg-app-background">
      <svg
        width={width * zoom}
        height={height * zoom}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label="Architecture map"
        onClick={() => onSelectNodeId(null)}
      >
        <defs>
          <marker
            id="cost-map-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
          </marker>
        </defs>

        {architecture.zones.map((zone) => {
          const zoneX = MARGIN + zone.columnStart * CELL_WIDTH - ZONE_PADDING;
          const zoneY =
            MARGIN +
            zone.rowStart * CELL_HEIGHT -
            ZONE_PADDING -
            ZONE_LABEL_HEIGHT;
          const lastNodeX = MARGIN + zone.columnEnd * CELL_WIDTH;
          const lastNodeY = MARGIN + zone.rowEnd * CELL_HEIGHT;
          return (
            <g key={zone.id}>
              <rect
                x={zoneX}
                y={zoneY}
                width={lastNodeX + NODE_WIDTH + ZONE_PADDING - zoneX}
                height={lastNodeY + NODE_HEIGHT + ZONE_PADDING - zoneY}
                rx={14}
                className="fill-panel-background/40 stroke-border-dark"
                strokeDasharray="5 5"
              />
              <text
                x={zoneX + ZONE_PADDING}
                y={zoneY + 16}
                className="fill-faint text-[10px] font-semibold uppercase tracking-[0.14em]"
              >
                {zone.label}
              </text>
            </g>
          );
        })}

        {edgeGeometry.map((edge) => (
          <path
            key={edge.key}
            d={edge.path}
            fill="none"
            markerEnd="url(#cost-map-arrow)"
            strokeWidth={isHighlightedEdge(edge) ? 2 : 1.2}
            className={cn(
              "transition-opacity",
              isHighlightedEdge(edge)
                ? "stroke-highlight-500"
                : "stroke-border-dark",
              selectedNodeId !== null &&
                !isHighlightedEdge(edge) &&
                "opacity-30"
            )}
          />
        ))}

        {architecture.nodes.map((node) => {
          const origin = nodeOrigin(node);
          const isSelected = node.id === selectedNodeId;
          const isNeighbour =
            selectedNodeId !== null &&
            architecture.edges.some(
              (edge) =>
                (edge.from === selectedNodeId && edge.to === node.id) ||
                (edge.to === selectedNodeId && edge.from === node.id)
            );
          const isDimmed =
            selectedNodeId !== null && !isSelected && !isNeighbour;
          const usageShare =
            node.usageMicroUsd === null || maxUsageMicroUsd <= 0
              ? 0
              : node.usageMicroUsd / maxUsageMicroUsd;
          const costTier =
            usageShare >= 0.6
              ? 3
              : usageShare >= 0.25
                ? 2
                : usageShare >= 0.05
                  ? 1
                  : 0;
          const borderClass =
            overlay === "health"
              ? STATE_BORDER_CLASS[node.state]
              : COST_TIER_BORDER_CLASS[
                  node.usageMicroUsd === null ? 0 : costTier
                ];
          const badge =
            overlay === "cost"
              ? node.usageMicroUsd === null
                ? "no spend mapped"
                : `${node.isEstimatedCost ? "≈ " : ""}${formatUsdCompact(node.usageMicroUsd)}`
              : truncateText(node.stateDetail ?? STATE_LABEL[node.state], 38);

          return (
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-label={`${node.label}: ${node.stateDetail ?? STATE_LABEL[node.state]}`}
              transform={`translate(${origin.x}, ${origin.y})`}
              opacity={isDimmed ? 0.45 : 1}
              className="cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-highlight-500"
              onClick={(event) => {
                event.stopPropagation();
                onSelectNodeId(node.id);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectNodeId(node.id);
                }
              }}
            >
              {isSelected && (
                <rect
                  x={-4}
                  y={-4}
                  width={NODE_WIDTH + 8}
                  height={NODE_HEIGHT + 8}
                  rx={12}
                  className="fill-transparent stroke-highlight-500"
                  strokeWidth={2}
                />
              )}
              <rect
                width={NODE_WIDTH}
                height={NODE_HEIGHT}
                rx={10}
                className={cn(
                  "fill-panel-background stroke-[1.5]",
                  borderClass
                )}
                strokeDasharray={
                  overlay === "health" && node.state === "inactive"
                    ? "4 3"
                    : undefined
                }
              />
              <text
                x={12}
                y={21}
                className="fill-foreground text-[12px] font-semibold"
              >
                {truncateText(node.label, 30)}
              </text>
              <text
                x={12}
                y={37}
                className="fill-muted-foreground text-[10.5px]"
              >
                {node.sublabel === null ? "" : truncateText(node.sublabel, 38)}
              </text>
              <circle
                cx={NODE_WIDTH - 12}
                cy={12}
                r={4}
                className={STATE_DOT_CLASS[node.state]}
              />
              <text
                x={12}
                y={62}
                className={
                  overlay === "cost" && node.usageMicroUsd !== null
                    ? "fill-foreground text-[10.5px]"
                    : "fill-muted-foreground text-[10.5px]"
                }
              >
                {badge}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
