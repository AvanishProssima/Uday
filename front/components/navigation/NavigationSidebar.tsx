import { FairUseCreditsUsage } from "@app/components/app/FairUseCreditsUsage";
import { TrialMessageUsage } from "@app/components/app/TrialMessageUsage";
import { SidebarBanners } from "@app/components/navigation/AppStatusBanner";
import type { SidebarNavigation } from "@app/components/navigation/config";
import { PanelSearchRow } from "@app/components/navigation/PanelSearchRow";
import { UserMenu } from "@app/components/UserMenu";
import { useFeatureFlags } from "@app/lib/auth/AuthContext";
import { FREE_TRIAL_PHONE_PLAN_CODE } from "@app/lib/plans/plan_codes";
import type { SubscriptionType } from "@app/types/plan";
import type { UserTypeWithWorkspaces, WorkspaceType } from "@app/types/user";
import { isAdmin } from "@app/types/user";
import {
  NavigationList,
  NavigationListItem,
  NavigationListLabel,
} from "@uday-tt/sparkle";
import React from "react";

interface NavigationSidebarProps {
  children: React.ReactNode;
  owner: WorkspaceType;
  subNavigation?: SidebarNavigation[] | null;
  // TODO(2024-06-19 flav) Move subscription to a hook.
  subscription: SubscriptionType;
  user: (UserTypeWithWorkspaces & { subscriberHash?: string | null }) | null;
}

/**
 * Collapsible navigation panel: banners, the sub-navigation of the current
 * section, contextual children (e.g. the conversations/pods sidebar), the
 * usage widget and the user menu. The main sections live in the
 * NavigationRail next to it.
 */
export const NavigationSidebar = React.forwardRef<
  HTMLDivElement,
  NavigationSidebarProps
>(function NavigationSidebar(
  {
    owner,
    subscription,
    subNavigation,
    children,
    user,
  }: NavigationSidebarProps,
  ref
) {
  const { hasFeature } = useFeatureFlags();

  return (
    <div ref={ref} className="flex min-w-0 grow flex-col">
      {/* Panel-top chrome (desktop): workspace row + ⌘K search row, per the
          approved design's panel spec. The user menu keeps its contents and
          simply anchors here instead of the panel bottom on desktop; mobile
          keeps the bottom placement below. */}
      <div className="hidden px-3 pt-4 pb-1 md:flex md:flex-col md:gap-3">
        {user && owner && subscription && (
          <UserMenu
            user={user}
            owner={owner}
            subscription={subscription}
            variant="panel"
          />
        )}
        <PanelSearchRow />
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          <SidebarBanners />
        </div>
        <NavigationList className="mx-sidebar-side-spacing">
          {subNavigation &&
            subNavigation.map((nav) => (
              <React.Fragment key={`nav-${nav.label}`}>
                {nav.label && <NavigationListLabel label={nav.label} />}
                {nav.menus
                  .filter(
                    (menu) => !menu.featureFlag || hasFeature(menu.featureFlag)
                  )
                  .map((menu) => (
                    <NavigationListItem
                      key={menu.id}
                      selected={menu.current}
                      disabled={menu.disabled}
                      label={menu.label}
                      icon={menu.icon}
                      href={menu.href}
                      target={menu.target}
                    />
                  ))}
              </React.Fragment>
            ))}
        </NavigationList>
      </div>
      <div className="flex grow flex-col">{children}</div>
      {subscription.plan.code === FREE_TRIAL_PHONE_PLAN_CODE ? (
        <div className="mx-3 mb-3">
          <TrialMessageUsage isAdmin={isAdmin(owner)} workspaceId={owner.sId} />
        </div>
      ) : (
        // Only mount when the plan has a fair-use credits limit so that the
        // fair-use-credits endpoint is never called for unlimited plans.
        subscription.plan.limits.assistant.maxAwuCredits !== -1 && (
          <FairUseCreditsUsage workspaceId={owner.sId} />
        )
      )}
      {user && (
        <div className="md:hidden">
          <UserMenu user={user} owner={owner} subscription={subscription} />
        </div>
      )}
    </div>
  );
});
