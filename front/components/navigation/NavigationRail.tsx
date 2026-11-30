import { useWelcomeTourGuide } from "@app/components/assistant/WelcomeTourGuideProvider";
import { useCommandPalette } from "@app/components/command_palette/CommandPaletteContext";
import {
  getCurrentNavigationId,
  type TabAppLayoutNavigation,
} from "@app/components/navigation/config";
import { useDesktopNavigation } from "@app/components/navigation/DesktopNavigationContext";
import { UdayLogoSquare } from "@app/components/UdayBrand";
import { useHashParam } from "@app/hooks/useHashParams";
import { useAppRouter } from "@app/lib/platform";
import { getConversationRoute } from "@app/lib/utils/router";
import { FULL_SCREEN_HASH_PARAM } from "@app/types/conversation_side_panel";
import type { WorkspaceType } from "@app/types/user";
import {
  Button,
  cn,
  Icon,
  LayoutLeft,
  LayoutRight,
  LinkWrapper,
  Plus,
  SearchMd,
} from "@uday-tt/sparkle";

interface NavigationRailProps {
  owner: WorkspaceType;
  navs: TabAppLayoutNavigation[];
}

/**
 * Desktop icon rail: brand mark, new conversation, search, the six main
 * sections, and the panel toggle. Always visible; the collapsible panel next
 * to it carries the contextual navigation. Hidden in fullscreen (the
 * FrameRenderer layout takes the whole viewport there), matching the
 * pre-rail shell where the toggle returned null when fullscreen.
 */
export function NavigationRail({ owner, navs }: NavigationRailProps) {
  const router = useAppRouter();
  const { open: openCommandPalette } = useCommandPalette();
  const { isNavigationBarOpen, toggleNavigationBar } = useDesktopNavigation();
  const { createAgentButtonRef } = useWelcomeTourGuide();
  const [fullScreenHash] = useHashParam(FULL_SCREEN_HASH_PARAM);
  const isFullScreen = fullScreenHash === "true";

  if (isFullScreen) {
    return null;
  }

  const activePath = router.isReady && router.pathname ? router.pathname : "";
  const currentId = getCurrentNavigationId(navs, activePath);

  return (
    <aside className="flex w-[84px] flex-none flex-col items-center border-r border-border bg-app-background py-4">
      <UdayLogoSquare className="h-8 w-8 rounded-lg" />
      <Button
        variant="highlight"
        icon={Plus}
        size="sm"
        className="mt-6 h-10 w-10 rounded-xl p-0"
        tooltip="New conversation"
        onClick={() => {
          void router.push(getConversationRoute(owner.sId));
        }}
        aria-label="New conversation"
      />
      <Button
        variant="ghost"
        icon={SearchMd}
        size="sm"
        className="mt-2 h-10 w-10 rounded-xl p-0 text-muted-foreground"
        tooltip="Search"
        onClick={openCommandPalette}
        aria-label="Search"
      />
      <nav
        className="mt-5 flex w-full flex-col items-center gap-1.5"
        aria-label="Main navigation"
      >
        {navs.map((tab) => (
          <div
            key={tab.id}
            ref={
              tab.id === "agents"
                ? // Welcome tour's "create agents" step anchors here since the
                  // home agent grid (its previous host) is gone.
                  createAgentButtonRef
                : (tab.ref ?? undefined)
            }
            className="flex w-full justify-center"
          >
            <LinkWrapper
              href={tab.href}
              className={cn(
                "flex h-[54px] w-[76px] flex-col items-center justify-center gap-1 rounded-xl text-[10.5px] font-medium",
                "text-muted-foreground transition-colors duration-150",
                "hover:bg-hover hover:text-foreground",
                currentId === tab.id && "bg-selected text-foreground"
              )}
            >
              <Icon visual={tab.icon} size="sm" />
              <span className="max-w-full truncate">{tab.label}</span>
            </LinkWrapper>
          </div>
        ))}
      </nav>
      <div className="grow" />
      <Button
        variant="ghost"
        icon={isNavigationBarOpen ? LayoutLeft : LayoutRight}
        size="sm"
        className="h-10 w-10 rounded-xl p-0 text-muted-foreground"
        tooltip={isNavigationBarOpen ? "Collapse sidebar" : "Open sidebar"}
        onClick={toggleNavigationBar}
        aria-label={isNavigationBarOpen ? "Collapse sidebar" : "Open sidebar"}
      />
    </aside>
  );
}
