import {
  ADMIN_ROUTE_PATTERNS,
  getTopNavigationTabs,
  isHomeConversationRoute,
  isPanelCollapsedByDefaultRoute,
  isPodsSectionRoute,
  subNavigationAdmin,
} from "@app/components/navigation/config";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { SubscriptionType } from "@app/types/plan";
import type { WhitelistableFeature } from "@app/types/shared/feature_flags";
import type { WorkspaceType } from "@app/types/user";
import { describe, expect, it } from "vitest";

/**
 * The Cost & Architecture entry is the one navigation item that leads to the
 * platform's own bill: it must appear for admins, only when the workspace
 * holds the operator feature flag.
 */

const denyAll = () => false;

function adminNavigation({
  sId,
  featureFlags = [],
}: {
  sId: string;
  featureFlags?: WhitelistableFeature[];
}) {
  const workspace = { sId, role: "admin" } as unknown as Parameters<
    typeof subNavigationAdmin
  >[0]["owner"];
  // The admin navigation only reads the plan's code from the subscription.
  const subscription = {
    plan: { code: "PRO_PLAN_SEAT_29" },
  } as unknown as SubscriptionType;
  return subNavigationAdmin({
    owner: workspace,
    currentRoute: `/w/${sId}/cost`,
    featureFlags,
    subscription,
    hasPermission: denyAll,
  });
}

describe("admin navigation: Cost & Architecture entry", () => {
  it("is tagged with the operator flag, which the sidebar hides entries on", async () => {
    const workspace = await WorkspaceFactory.basic();

    const withoutFlag = adminNavigation({ sId: workspace.sId }).flatMap(
      (menu) => menu.menus
    );
    const entry = withoutFlag.find((item) => item.id === "cost_dashboard");
    expect(entry?.featureFlag).toBe("cost_dashboard");

    // The sidebar shows a menu entry when it has no flag or holds it
    // (NavigationSidebar): the entry is only shown with the flag.
    const shownWithoutFlag = withoutFlag.filter(
      (item) => item.featureFlag === undefined
    );
    expect(shownWithoutFlag.map((item) => item.id)).not.toContain(
      "cost_dashboard"
    );

    const withFlag = adminNavigation({
      sId: workspace.sId,
      featureFlags: ["cost_dashboard"],
    }).flatMap((menu) => menu.menus);
    expect(
      withFlag
        .filter(
          (item) =>
            item.featureFlag === undefined ||
            ["cost_dashboard"].includes(item.featureFlag)
        )
        .map((item) => item.id)
    ).toContain("cost_dashboard");
  });

  it("links to the dashboard and is marked current on its route", async () => {
    const workspace = await WorkspaceFactory.basic();

    const entry = adminNavigation({
      sId: workspace.sId,
      featureFlags: ["cost_dashboard"],
    })
      .flatMap((menu) => menu.menus)
      .find((item) => item.id === "cost_dashboard");

    expect(entry).toMatchObject({
      label: "Cost & Architecture",
      href: `/w/${workspace.sId}/cost`,
      current: true,
      disabled: false,
      featureFlag: "cost_dashboard",
    });
    expect(ADMIN_ROUTE_PATTERNS.cost_dashboard).toEqual(["/w/[wId]/cost"]);
  });
});

const owner = {
  id: 0,
  sId: "ws1",
  name: "Test Workspace",
  role: "admin",
  segmentation: null,
  whiteListedProviders: null,
  defaultEmbeddingProvider: null,
  metadata: null,
  sharingPolicy: "all_scopes",
  metronomeCustomerId: null,
  regionalModelsOnly: false,
} satisfies WorkspaceType;

const NO_REF = { current: null };

function tabs({
  canManageAgents = true,
  canCreateSkill = true,
  showAdminSection = true,
}: {
  canManageAgents?: boolean;
  canCreateSkill?: boolean;
  showAdminSection?: boolean;
} = {}) {
  return getTopNavigationTabs(
    owner,
    NO_REF,
    showAdminSection,
    showAdminSection ? `/w/${owner.sId}/members` : null,
    canManageAgents,
    canCreateSkill
  );
}

function currentIds(route: string): string[] {
  return tabs()
    .filter((tab) => tab.isCurrent(route))
    .map((tab) => tab.id);
}

describe("getTopNavigationTabs", () => {
  it("returns the six sections in order with the renamed label", () => {
    expect(tabs().map((tab) => tab.id)).toEqual([
      "conversations",
      "pods",
      "agents",
      "skills",
      "data_sources",
      "settings",
    ]);
    expect(tabs()[0].label).toBe("Conversations");
  });

  it("gates Agents and Skills like the sidebar '...' menu", () => {
    expect(
      tabs({ canManageAgents: false, canCreateSkill: false }).map(
        (tab) => tab.id
      )
    ).toEqual(["conversations", "pods", "data_sources", "settings"]);

    expect(tabs({ canManageAgents: false }).map((tab) => tab.id)).not.toContain(
      "agents"
    );
    expect(tabs({ canCreateSkill: false }).map((tab) => tab.id)).not.toContain(
      "skills"
    );
  });

  it("omits the Admin section when no admin surface is reachable", () => {
    expect(
      tabs({ showAdminSection: false }).map((tab) => tab.id)
    ).not.toContain("settings");
  });

  it("routes the section hrefs", () => {
    const byId = Object.fromEntries(tabs().map((tab) => [tab.id, tab.href]));
    expect(byId.conversations).toBe("/w/ws1/conversation/new");
    expect(byId.pods).toBe("/w/ws1/pods");
    expect(byId.agents).toBe("/w/ws1/builder/agents");
    expect(byId.skills).toBe("/w/ws1/builder/skills");
    expect(byId.settings).toBe("/w/ws1/members");
  });

  it("attaches the welcome-tour ref to the Spaces tab", () => {
    const ref = { current: null };
    const tabsWithRef = getTopNavigationTabs(
      owner,
      ref,
      true,
      `/w/${owner.sId}/members`,
      true,
      true
    );
    expect(tabsWithRef.find((tab) => tab.id === "data_sources")?.ref).toBe(ref);
  });

  it("claims conversations routes for the Conversations section only", () => {
    expect(currentIds("/w/ws1/conversation/new")).toEqual(["conversations"]);
    expect(currentIds("/w/ws1/conversation/abc123")).toEqual(["conversations"]);
    // Next.js-style pattern pathnames also match.
    expect(currentIds("/w/[wId]/conversation/[cId]")).toEqual([
      "conversations",
    ]);
  });

  it("claims pods routes AND legacy /conversation/space/:spaceId for Pods", () => {
    expect(currentIds("/w/ws1/pods")).toEqual(["pods"]);
    expect(currentIds("/w/ws1/pods/spcBidDsk2")).toEqual(["pods"]);
    expect(currentIds("/w/[wId]/pods/[podId]")).toEqual(["pods"]);
    // Legacy space URLs redirect to /pods/:podId, so Pods is current there.
    expect(currentIds("/w/ws1/conversation/space/spcBidDsk2")).toEqual([
      "pods",
    ]);
  });

  it("claims builder routes for Agents and Skills", () => {
    expect(currentIds("/w/ws1/builder/agents")).toEqual(["agents"]);
    expect(currentIds("/w/ws1/builder/agents/create")).toEqual(["agents"]);
    expect(currentIds("/w/ws1/builder/agents/a1/edit")).toEqual(["agents"]);
    expect(currentIds("/w/ws1/builder/skills")).toEqual(["skills"]);
    expect(currentIds("/w/ws1/builder/skills/new")).toEqual(["skills"]);
  });

  it("does not over-match pattern-form prefixes (segment must end)", () => {
    expect(currentIds("/w/[wId]/podsXYZ")).toEqual([]);
    expect(currentIds("/w/[wId]/builder/agentsXYZ")).toEqual([]);
    expect(currentIds("/w/[wId]/builder/skillsXYZ")).toEqual([]);
  });
});

describe("isPodsSectionRoute", () => {
  it("matches pods routes (concrete and pattern forms)", () => {
    expect(isPodsSectionRoute("/w/ws1/pods")).toBe(true);
    expect(isPodsSectionRoute("/w/ws1/pods/spcBidDsk2")).toBe(true);
    expect(isPodsSectionRoute("/w/[wId]/pods/[podId]")).toBe(true);
  });

  it("matches the legacy /conversation/space/:spaceId URLs claimed by Pods", () => {
    expect(isPodsSectionRoute("/w/ws1/conversation/space/spcBidDsk2")).toBe(
      true
    );
    expect(isPodsSectionRoute("/w/[wId]/conversation/space/[spaceId]")).toBe(
      true
    );
  });

  it("does not match other sections or embedded segments", () => {
    expect(isPodsSectionRoute("/w/ws1/conversation/new")).toBe(false);
    expect(isPodsSectionRoute("/w/ws1/builder/agents")).toBe(false);
    expect(isPodsSectionRoute("/w/ws1/builder/podsXYZ")).toBe(false);
    expect(isPodsSectionRoute("/w/ws1/podsuffix")).toBe(false);
    expect(isPodsSectionRoute("")).toBe(false);
  });
});

describe("isHomeConversationRoute", () => {
  it("matches the home screen (concrete and pattern forms)", () => {
    expect(isHomeConversationRoute("/w/ws1/conversation/new")).toBe(true);
    expect(isHomeConversationRoute("/w/[wId]/conversation/new")).toBe(true);
  });

  it("does not match conversations, other sections, or suffixes", () => {
    expect(isHomeConversationRoute("/w/ws1/conversation/conv123")).toBe(false);
    expect(isHomeConversationRoute("/w/ws1/pods")).toBe(false);
    expect(isHomeConversationRoute("/w/ws1/conversation/newXYZ")).toBe(false);
    expect(isHomeConversationRoute("/w/ws1/conversation/new/extra")).toBe(
      false
    );
    expect(isHomeConversationRoute("")).toBe(false);
  });
});

describe("isPanelCollapsedByDefaultRoute", () => {
  it("collapses panel by default on home, agents list, and skills list (concrete and pattern forms)", () => {
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/conversation/new")).toBe(
      true
    );
    expect(isPanelCollapsedByDefaultRoute("/w/[wId]/conversation/new")).toBe(
      true
    );
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/builder/agents")).toBe(true);
    expect(isPanelCollapsedByDefaultRoute("/w/[wId]/builder/agents")).toBe(
      true
    );
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/builder/skills")).toBe(true);
    expect(isPanelCollapsedByDefaultRoute("/w/[wId]/builder/skills")).toBe(
      true
    );
  });

  it("keeps panel open on conversations, pods, spaces, admin, and non-list subroutes", () => {
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/conversation/conv123")).toBe(
      false
    );
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/pods")).toBe(false);
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/spaces/spcAvadh01")).toBe(
      false
    );
    expect(
      isPanelCollapsedByDefaultRoute(
        "/w/ws1/spaces/spcAvadh01/categories/managed"
      )
    ).toBe(false);
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/members")).toBe(false);
    expect(isPanelCollapsedByDefaultRoute("/w/ws1/builder/agentsXYZ")).toBe(
      false
    );
    expect(isPanelCollapsedByDefaultRoute("")).toBe(false);
  });
});
