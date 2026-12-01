import {
  getCurrentNavigationId,
  type TabAppLayoutNavigation,
} from "@app/components/navigation/config";
import { LinkWrapper } from "@app/lib/platform";
import { cn, Icon } from "@uday-tt/sparkle";

interface MobileTabBarProps {
  navs: TabAppLayoutNavigation[];
  activePath: string;
}

export function MobileTabBar({ navs, activePath }: MobileTabBarProps) {
  // Show up to 5 primary top-level sections in the bottom bar; Admin & UserMenu
  // remain reachable through the mobile navigation sheet trigger.
  const tabs = navs
    .filter(
      (tab): tab is TabAppLayoutNavigation & { href: string } =>
        tab.id !== "admin" && typeof tab.href === "string"
    )
    .slice(0, 5);
  if (tabs.length === 0) {
    return null;
  }

  const currentId = getCurrentNavigationId(navs, activePath);

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 grid h-16 border-t border-separator bg-panel-background pb-2"
      style={{
        gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`,
      }}
    >
      {tabs.map((tab) => {
        const isActive = currentId === tab.id;
        return (
          <LinkWrapper
            key={tab.id}
            href={tab.href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-medium transition-colors",
              isActive ? "text-highlight" : "text-faint"
            )}
          >
            <Icon visual={tab.icon} size="sm" />
            <span className="truncate">{tab.label}</span>
          </LinkWrapper>
        );
      })}
    </nav>
  );
}
