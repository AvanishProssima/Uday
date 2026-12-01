import { INPUT_BAR_COMPACT_SURFACE_CLASSES } from "@app/components/assistant/conversation/input_bar/inputBarCompactStyles";
import { useWelcomeTourGuide } from "@app/components/assistant/WelcomeTourGuideProvider";
import {
  getCurrentNavigationId,
  getTopNavigationTabs,
  type SidebarNavigation,
  type TabAppLayoutNavigation,
} from "@app/components/navigation/config";
import { MobileTabBar } from "@app/components/navigation/MobileTabBar";
import { NavigationRail } from "@app/components/navigation/NavigationRail";
import { NavigationSidebar } from "@app/components/navigation/NavigationSidebar";
import { SidebarContext } from "@app/components/sparkle/SidebarContext";
import { useAppRouter } from "@app/lib/platform";
import { useWorkspacePermissions } from "@app/lib/swr/permissions";
import { useUser } from "@app/lib/swr/user";
import type {
  ConcreteResourceType,
  GrantVerb,
} from "@app/types/group_permissions";
import type { SubscriptionType } from "@app/types/plan";
import type { WorkspaceType } from "@app/types/user";
import { isManager } from "@app/types/user";
import { VisuallyHidden } from "@radix-ui/react-visually-hidden";
import {
  Button,
  cn,
  Menu01,
  NavigationList,
  NavigationListItem,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  XClose,
} from "@uday-tt/sparkle";
import type React from "react";
import { useContext, useMemo } from "react";

const MOBILE_NAV_MENU_BUTTON_CLASSES = cn(
  INPUT_BAR_COMPACT_SURFACE_CLASSES,
  "transition-none",
  "hover:border-transparent hover:bg-hover hover:backdrop-blur-none",
  "active:border-transparent active:bg-primary-300 active:backdrop-blur-none"
);

function getAdminSectionHref(
  owner: WorkspaceType,
  hasPermission: (
    verb: GrantVerb,
    resourceType: ConcreteResourceType
  ) => boolean
): string | null {
  if (isManager(owner)) {
    return `/w/${owner.sId}/members`;
  }
  if (hasPermission("admin", "billing")) {
    return `/w/${owner.sId}/billing`;
  }
  if (hasPermission("admin", "security")) {
    return `/w/${owner.sId}/identity-and-provisioning`;
  }
  return null;
}

interface NavigationProps {
  hideSidebar: boolean;
  owner: WorkspaceType;
  subscription: SubscriptionType;
  navChildren?: React.ReactNode;
  subNavigation?: SidebarNavigation[] | null;
  isNavigationBarOpen: boolean;
  setNavigationBarOpen: (isOpen: boolean) => void;
  isMobile: boolean;
}

export function Navigation({
  hideSidebar,
  owner,
  subscription,
  navChildren,
  subNavigation,
  isNavigationBarOpen,
  setNavigationBarOpen,
  isMobile,
}: NavigationProps) {
  const { sidebarOpen, setSidebarOpen } = useContext(SidebarContext);
  const router = useAppRouter();

  const { user } = useUser();

  const { hasPermission } = useWorkspacePermissions();
  const { spaceMenuButtonRef } = useWelcomeTourGuide();

  const adminSectionHref = getAdminSectionHref(owner, hasPermission);
  const showAdminSection = adminSectionHref !== null;

  // Same gates as the sidebar "..." menu: manage = create OR publish on
  // agents; skills require the create permission.
  const canManageAgents =
    hasPermission("create", "agent") || hasPermission("publish", "agent");
  const canCreateSkill = hasPermission("create", "skill");

  const navs = useMemo(
    () =>
      getTopNavigationTabs(
        owner,
        spaceMenuButtonRef,
        showAdminSection,
        adminSectionHref,
        canManageAgents,
        canCreateSkill
      ),
    [
      owner,
      spaceMenuButtonRef,
      showAdminSection,
      adminSectionHref,
      canManageAgents,
      canCreateSkill,
    ]
  );

  const activePath = router.isReady && router.pathname ? router.pathname : "";

  if (hideSidebar) {
    return null;
  }

  return (
    <div
      className={cn(
        "flex shrink-0 overflow-x-hidden",
        "text-primary",
        "bg-app-background"
      )}
    >
      {isMobile ? (
        <>
          <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
            <div className="fixed left-0 top-0 z-40 flex shrink-0 items-center px-2 pt-2">
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  icon={Menu01}
                  className={MOBILE_NAV_MENU_BUTTON_CLASSES}
                  onClick={() => setSidebarOpen(true)}
                  aria-label="Open navigation"
                />
              </SheetTrigger>
            </div>
            <SheetContent
              side="left"
              className="flex w-full max-w-xs flex-1 bg-app-background"
            >
              <SheetHeader className="bg-app-background p-0" hideButton={true}>
                <VisuallyHidden>
                  <SheetTitle className="hidden" />
                </VisuallyHidden>
              </SheetHeader>
              <MobileSectionsList
                navs={navs}
                activePath={activePath}
                onClose={() => setSidebarOpen(false)}
              />
              <NavigationSidebar
                subscription={subscription}
                owner={owner}
                subNavigation={subNavigation}
                user={user}
              >
                {navChildren && navChildren}
              </NavigationSidebar>
            </SheetContent>
          </Sheet>
          <MobileTabBar navs={navs} activePath={activePath} />
        </>
      ) : (
        <>
          <NavigationRail owner={owner} navs={navs} />
          <div
            className={cn(
              "transition-width flex-none overflow-hidden duration-150 ease-out flex flex-col",
              isNavigationBarOpen ? "w-[276px]" : "w-0"
            )}
          >
            <div className="flex-1 bg-app-background inset-y-0 z-0 w-[276px] flex flex-col border-r border-border">
              <NavigationSidebar
                owner={owner}
                subscription={subscription}
                subNavigation={subNavigation}
                user={user}
              >
                {navChildren && navChildren}
              </NavigationSidebar>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

interface MobileSectionsListProps {
  navs: TabAppLayoutNavigation[];
  activePath: string;
  onClose: () => void;
}

function MobileSectionsList({
  navs,
  activePath,
  onClose,
}: MobileSectionsListProps) {
  const currentId = getCurrentNavigationId(navs, activePath);

  return (
    <NavigationList className="mx-sidebar-side-spacing shrink-0">
      {navs.map((tab) => (
        <NavigationListItem
          key={tab.id}
          selected={currentId === tab.id}
          label={tab.label}
          icon={tab.icon}
          href={tab.href}
        />
      ))}
      <NavigationListItem label="Close" icon={XClose} onClick={onClose} />
    </NavigationList>
  );
}
