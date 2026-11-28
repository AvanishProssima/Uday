import { CostArchitectureMap } from "@app/components/pages/workspace/cost/CostArchitectureMap";
import { CostNodeInspector } from "@app/components/pages/workspace/cost/CostNodeInspector";
import {
  formatDay,
  formatUsd,
} from "@app/components/pages/workspace/cost/format";
import type { GetCostDashboardResponseBody } from "@app/lib/api/costs/types";
import {
  Button,
  ButtonsSwitch,
  ButtonsSwitchList,
  Page,
  ZoomIn,
  ZoomOut,
} from "@uday-tt/sparkle";
import { useState } from "react";

interface CostArchitectureTabProps {
  dashboard: GetCostDashboardResponseBody;
}

const ZOOM_STEPS = [0.75, 1, 1.25, 1.5] as const;

/**
 * The platform as a map: what it is built from, what is live, what is
 * healthy, and which part costs what.
 */
export function CostArchitectureTab({ dashboard }: CostArchitectureTabProps) {
  const { architecture } = dashboard;
  const [overlay, setOverlay] = useState<"cost" | "health">("cost");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState(1);
  const zoom = ZOOM_STEPS[zoomIndex];

  const selectedNode =
    architecture.nodes.find((node) => node.id === selectedNodeId) ?? null;

  const unmappedSpend = architecture.unmappedSpend.filter(
    (line) => line.usageMicroUsd !== 0
  );

  return (
    <div className="flex flex-col gap-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ButtonsSwitchList defaultValue="cost" size="xs">
            <ButtonsSwitch
              value="cost"
              label="Cost"
              onClick={() => setOverlay("cost")}
            />
            <ButtonsSwitch
              value="health"
              label="Health"
              onClick={() => setOverlay("health")}
            />
          </ButtonsSwitchList>
          <span className="text-xs text-muted-foreground">
            {overlay === "cost"
              ? "Border brightness = share of the period's spend. ≈ marks an apportioned amount."
              : "Border colour = live state from ECS and the CloudWatch alarms."}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            icon={ZoomOut}
            variant="ghost"
            size="xs"
            disabled={zoomIndex === 0}
            tooltip="Zoom out"
            onClick={() => setZoomIndex((index) => Math.max(index - 1, 0))}
          />
          <span className="min-w-10 text-center text-xs text-muted-foreground">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            icon={ZoomIn}
            variant="ghost"
            size="xs"
            disabled={zoomIndex === ZOOM_STEPS.length - 1}
            tooltip="Zoom in"
            onClick={() =>
              setZoomIndex((index) =>
                Math.min(index + 1, ZOOM_STEPS.length - 1)
              )
            }
          />
        </div>
      </div>

      <div className="flex flex-col gap-4 @4xl:flex-row @4xl:items-start">
        <div className="min-w-0 flex-1">
          <CostArchitectureMap
            architecture={architecture}
            overlay={overlay}
            selectedNodeId={selectedNodeId}
            onSelectNodeId={setSelectedNodeId}
            zoom={zoom}
          />
        </div>
        {selectedNode !== null && (
          <div className="w-full shrink-0 @4xl:w-80">
            <CostNodeInspector
              node={selectedNode}
              architecture={architecture}
              onSelectNodeId={setSelectedNodeId}
            />
          </div>
        )}
      </div>

      <Page.P variant="secondary">
        Live inventory:{" "}
        {architecture.isInventoryAvailable
          ? `read on ${architecture.inventoryAsOfDay ?? "an unknown day"}`
          : "not available — node state is unknown until the inventory can be read."}{" "}
        Alarms: {architecture.alarmsAsOfDay ?? "never read"}.{" "}
        {architecture.undrawnNote}
      </Page.P>

      {(architecture.unmappedServices.length > 0 ||
        architecture.missingServices.length > 0 ||
        unmappedSpend.length > 0) && (
        <section className="rounded-lg border border-warning-500/50 bg-background p-4">
          <h3 className="heading-sm text-foreground">
            The map and reality differ
          </h3>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-xs text-muted-foreground">
            {architecture.unmappedServices.length > 0 && (
              <li>
                Running in ECS but not on the map:{" "}
                {architecture.unmappedServices.join(", ")}
              </li>
            )}
            {architecture.missingServices.length > 0 && (
              <li>
                On the map but not found running:{" "}
                {architecture.missingServices.join(", ")}
              </li>
            )}
            {unmappedSpend.length > 0 && (
              <li>
                {formatUsd(architecture.unmappedUsageMicroUsd)} of the period's
                Uday-account usage is not attributed to any node (listed below).
              </li>
            )}
          </ul>
        </section>
      )}

      {unmappedSpend.length > 0 && (
        <section>
          <h3 className="heading-sm text-foreground">
            Spend no node accounts for
          </h3>
          <ul className="mt-2 flex flex-col gap-1">
            {unmappedSpend.slice(0, 12).map((line) => (
              <li
                key={`${line.service}|${line.usageType}`}
                className="flex items-baseline justify-between gap-3 border-b border-border py-1.5 text-xs last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="text-foreground">{line.usageType}</span>
                  <span className="ml-2 text-muted-foreground">
                    {line.service}
                  </span>
                </span>
                <span className="whitespace-nowrap text-foreground">
                  {formatUsd(line.usageMicroUsd)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {architecture.fargate !== null && (
        <Page.P variant="secondary">
          Fargate bills one pool for every service:{" "}
          {formatUsd(architecture.fargate.poolMicroUsd)} over the period. It is
          split across services by size and task count (placed on{" "}
          {architecture.fargate.allocatedServiceCount} services), so each
          service's share is an estimate.
        </Page.P>
      )}

      {architecture.unassignedAlarms.length > 0 && (
        <section>
          <h3 className="heading-sm text-foreground">
            Alarms not tied to a node
          </h3>
          <ul className="mt-2 flex flex-col gap-1 text-xs">
            {architecture.unassignedAlarms.map((alarm) => (
              <li
                key={alarm.alarmName}
                className="flex items-baseline justify-between gap-3"
              >
                <span className="text-foreground">{alarm.alarmName}</span>
                <span
                  className={
                    alarm.state === "ALARM"
                      ? "text-red-500"
                      : "text-muted-foreground"
                  }
                >
                  {alarm.state === "INSUFFICIENT_DATA"
                    ? "No data"
                    : alarm.state}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {selectedNode === null && (
        <Page.P variant="secondary">
          Data for {dashboard.period.startDay} to{" "}
          {formatDay(dashboard.period.endDay)}. Select a node for its details.
        </Page.P>
      )}
    </div>
  );
}
