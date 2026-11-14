import {
  buildPostLoginUrl,
  pickPostLoginWorkspaceId,
} from "@app/lib/api/login";
import type { LightWorkspaceType } from "@app/types/user";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

describe("buildPostLoginUrl", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_UDAY_APP_URL", "https://app.test");
    vi.stubEnv("REGION", "europe-west1");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("plain workspace URL for returning users", () => {
    expect(buildPostLoginUrl("ws-1")).toBe(
      "https://app.test/w/ws-1?region=europe-west1"
    );
  });

  it("first login lands on the profile wizard", () => {
    expect(buildPostLoginUrl("ws-1", { welcome: true })).toBe(
      "https://app.test/w/ws-1/welcome?region=europe-west1"
    );
  });

  it("plan selection precedes the wizard for fresh workspace creators", () => {
    expect(
      buildPostLoginUrl("ws-1", { welcome: true, planSelection: true })
    ).toBe("https://app.test/w/ws-1/choose-plan?welcome=1&region=europe-west1");
  });

  it("plan selection without the welcome flag targets the product directly", () => {
    expect(buildPostLoginUrl("ws-1", { planSelection: true })).toBe(
      "https://app.test/w/ws-1/choose-plan?region=europe-west1"
    );
  });

  it("carries conversation deep-link and utm params through", () => {
    expect(
      buildPostLoginUrl("ws-1", {
        welcome: true,
        conversationId: "conv-9",
        utmParams: { utm_source: "newsletter" },
      })
    ).toBe(
      "https://app.test/w/ws-1/welcome?cId=conv-9&utm_source=newsletter&region=europe-west1"
    );
  });
});
