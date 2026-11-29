import {
  ADMIN_ROUTE_PATTERNS,
  subNavigationAdmin,
} from "@app/components/navigation/config";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { SubscriptionType } from "@app/types/plan";
import type { WhitelistableFeature } from "@app/types/shared/feature_flags";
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
