import { getApprovalArgsLabel } from "@app/lib/actions/tool_approval_labels";
import { SpaceResource } from "@app/lib/resources/space_resource";
import { INTERNAL_MIME_TYPES } from "@uday-tt/client";
import { describe, expect, it, vi } from "vitest";

describe("getApprovalArgsLabel", () => {
  it("returns a label with project URI when space cannot be resolved", async () => {
    const fetchByIdSpy = vi
      .spyOn(SpaceResource, "fetchById")
      .mockResolvedValue(null);

    const auth = {
      getNonNullableWorkspace: () => ({ sId: "ws123" }),
    } as never;

    await expect(
      getApprovalArgsLabel({
        auth,
        internalMCPServerName: "pod_manager",
        toolName: "create_conversation",
        agentName: "assistant",
        inputs: {
          udayPod: {
            uri: "pod://uday/w/ws123/pods/prj456",
            mimeType: INTERNAL_MIME_TYPES.TOOL_INPUT.UDAY_POD,
          },
        },
        argumentsRequiringApproval: ["udayPod"],
      })
    ).resolves.toBe(
      'Always allow @assistant to Create Conversation in "pod://uday/w/ws123/pods/prj456".'
    );

    expect(fetchByIdSpy).toHaveBeenCalledWith(auth, "prj456");
  });

  it("returns a label with resolved space name", async () => {
    const fetchByIdSpy = vi
      .spyOn(SpaceResource, "fetchById")
      .mockResolvedValue({ name: "Revenue Ops" } as never);

    const auth = {
      getNonNullableWorkspace: () => ({ sId: "ws123" }),
    } as never;

    await expect(
      getApprovalArgsLabel({
        auth,
        internalMCPServerName: "pod_manager",
        toolName: "create_conversation",
        agentName: "assistant",
        inputs: {
          udayPod: {
            uri: "pod://uday/w/ws123/pods/prj456",
            mimeType: INTERNAL_MIME_TYPES.TOOL_INPUT.UDAY_POD,
          },
        },
        argumentsRequiringApproval: ["udayPod"],
      })
    ).resolves.toBe(
      'Always allow @assistant to Create Conversation in "Revenue Ops".'
    );

    expect(fetchByIdSpy).toHaveBeenCalledWith(auth, "prj456");
  });
});
