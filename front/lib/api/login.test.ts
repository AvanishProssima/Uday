import { pickPostLoginWorkspaceId } from "@app/lib/api/login";
import type { LightWorkspaceType } from "@app/types/user";
import { describe, expect, it } from "vitest";

function ws(
  sId: string,
  workOSOrganizationId: string | null = null
): LightWorkspaceType {
  return {
    id: 0,
    sId,
    name: sId,
    role: "user",
    segmentation: null,
    whiteListedProviders: null,
    defaultEmbeddingProvider: null,
    regionalModelsOnly: false,
    sharingPolicy: "workspace_only",
    metronomeCustomerId: null,
    workOSOrganizationId,
  };
}

describe("pickPostLoginWorkspaceId", () => {
  const workspaces = [
    ws("ws-first", "org_first"),
    ws("ws-second", "org_second"),
    ws("ws-noorg"),
  ];

  it("explicit target workspace wins", () => {
    expect(
      pickPostLoginWorkspaceId({
        targetWorkspaceId: "ws-target",
        sessionOrganizationId: "org_second",
        workspaces,
      })
    ).toBe("ws-target");
  });

  it("falls back to the workspace of the authenticated organization", () => {
    expect(
      pickPostLoginWorkspaceId({
        sessionOrganizationId: "org_second",
        workspaces,
      })
    ).toBe("ws-second");
    expect(
      pickPostLoginWorkspaceId({
        sessionOrganizationId: "org_first",
        workspaces,
      })
    ).toBe("ws-first");
  });

  it("first workspace when the session organization is unknown or unmatched", () => {
    expect(pickPostLoginWorkspaceId({ workspaces })).toBe("ws-first");
    expect(
      pickPostLoginWorkspaceId({
        sessionOrganizationId: "org_unknown",
        workspaces,
      })
    ).toBe("ws-first");
    expect(
      pickPostLoginWorkspaceId({
        sessionOrganizationId: null,
        workspaces,
      })
    ).toBe("ws-first");
  });
});
