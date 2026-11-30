import { FairUseCreditsUsage } from "@app/components/app/FairUseCreditsUsage";
import { TrialMessageUsage } from "@app/components/app/TrialMessageUsage";
import { useCommandPalette } from "@app/components/command_palette/CommandPaletteContext";
import { SidebarBanners } from "@app/components/navigation/AppStatusBanner";
import type { SidebarNavigation } from "@app/components/navigation/config";
import { UserMenu } from "@app/components/UserMenu";
import { useFeatureFlags } from "@app/lib/auth/AuthContext";
import { FREE_TRIAL_PHONE_PLAN_CODE } from "@app/lib/plans/plan_codes";
import type { SubscriptionType } from "@app/types/plan";
import type { UserTypeWithWorkspaces, WorkspaceType } from "@app/types/user";
import { isAdmin } from "@app/types/user";
import {
  Icon,
  NavigationList,
  NavigationListItem,
  NavigationListLabel,
  SearchMd,
} from "@uday-tt/sparkle";
import React from "react";

/**
 * Panel-top chrome per the approved design: a ⌘K search row that opens the
 * command palette. Desktop only — the mobile sheet keeps its own pattern.
 */
function PanelSearchRow() {
  const { open } = useCommandPalette();
  return (
    <button
      type="button"
      onClick={open}
      className="flex h-[38px] w-full items-center gap-2 rounded-[10px] border border-border-dark bg-panel-background px-3 text-sm text-muted-foreground shadow-sm transition-colors hover:border-highlight-400"
    >
      <Icon visual={SearchMd} size="sm" className="text-faint" />
      <span className="grow text-left">Search</span>
      <span
        aria-hidden="true"
        className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-border-dark bg-muted-background px-1 font-mono text-[10.5px] leading-none text-muted-foreground"
      >
        ⌘
      </span>
      <span
        aria-hidden="true"
        className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-border-dark bg-muted-background px-1 font-mono text-[10.5px] leading-none text-muted-foreground"
      >
        K
      </span>
    </button>
  );
}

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
