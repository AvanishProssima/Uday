import { launchCostCollectorWorkflow } from "@app/temporal/cost_collector/client";
import { QUEUE_NAME } from "@app/temporal/cost_collector/config";
import { costCollectorWorkflow } from "@app/temporal/cost_collector/workflows";
import {
  WorkflowExecutionAlreadyStartedError,
  WorkflowIdReusePolicy,
} from "@temporalio/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockWorkflowStart } = vi.hoisted(() => ({
  mockWorkflowStart: vi.fn(),
}));

vi.mock("@app/lib/temporal", () => ({
  getTemporalClientForFrontNamespace: vi.fn(async () => ({
    workflow: {
      start: mockWorkflowStart,
    },
  })),
}));

describe("launchCostCollectorWorkflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWorkflowStart.mockResolvedValue(undefined);
  });

  it("starts the manual run under the shared id and allows restarting after close", async () => {
    const result = await launchCostCollectorWorkflow();

    expect(result.isOk()).toBe(true);
    expect(mockWorkflowStart).toHaveBeenCalledWith(
      costCollectorWorkflow,
      expect.objectContaining({
        args: [{ trigger: "manual" }],
        taskQueue: QUEUE_NAME,
        workflowId: "cost-collector-workflow",
        // ALLOW_DUPLICATE (the SDK default, stated for intent): Temporal
        // refuses the start only while an execution with this id is open —
        // "Run now" cannot stack, but it can run again once the previous
        // collection has finished. REJECT_DUPLICATE would refuse every
        // restart after the first, for as long as the closed execution
        // survives namespace retention.
        workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE,
      })
    );
  });

  it("reports already-running when Temporal refuses the start", async () => {
    mockWorkflowStart.mockRejectedValue(
      new WorkflowExecutionAlreadyStartedError(
        "already started",
        "cost-collector-workflow",
        "costCollectorWorkflow"
      )
    );

    const result = await launchCostCollectorWorkflow();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("already_running");
    }
  });

  it("reports a launch failure for any other error", async () => {
    mockWorkflowStart.mockRejectedValue(new Error("transport is closed"));

    const result = await launchCostCollectorWorkflow();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("launch_failed");
    }
  });
});
