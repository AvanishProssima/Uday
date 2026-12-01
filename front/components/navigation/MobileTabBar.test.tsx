// @vitest-environment jsdom

import type { TabAppLayoutNavigation } from "@app/components/navigation/config";
import { MobileTabBar } from "@app/components/navigation/MobileTabBar";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@app/lib/platform", () => ({
  LinkWrapper: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const DummyIcon = () => <svg />;

const SAMPLE_NAVS: TabAppLayoutNavigation[] = [
  {
    id: "conversations",
    label: "Conversations",
    icon: DummyIcon,
    href: "/w/test/conversation/new",
    isCurrent: (p) => p.includes("/conversation"),
  },
  {
    id: "pods",
    label: "Pods",
    icon: DummyIcon,
    href: "/w/test/pods",
    isCurrent: (p) => p.includes("/pods"),
  },
  {
    id: "agents",
    label: "Agents",
    icon: DummyIcon,
    href: "/w/test/builder/agents",
    isCurrent: (p) => p.includes("/builder/agents"),
  },
  {
    id: "skills",
    label: "Skills",
    icon: DummyIcon,
    href: "/w/test/builder/skills",
    isCurrent: (p) => p.includes("/builder/skills"),
  },
  {
    id: "spaces",
    label: "Spaces",
    icon: DummyIcon,
    href: "/w/test/spaces",
    isCurrent: (p) => p.includes("/spaces"),
  },
  {
    id: "admin",
    label: "Admin",
    icon: DummyIcon,
    href: "/w/test/members",
    isCurrent: (p) => p.includes("/members"),
  },
];

describe("MobileTabBar", () => {
  it("renders up to 5 primary tabs and excludes admin (which lives in the mobile sheet)", () => {
    render(
      <MobileTabBar navs={SAMPLE_NAVS} activePath="/w/test/conversation/new" />
    );

    const nav = screen.getByRole("navigation", { name: "Mobile navigation" });
    const links = nav.querySelectorAll("a");
    expect(links).toHaveLength(5);
    expect(screen.getByText("Conversations")).toBeTruthy();
    expect(screen.getByText("Pods")).toBeTruthy();
    expect(screen.getByText("Agents")).toBeTruthy();
    expect(screen.getByText("Skills")).toBeTruthy();
    expect(screen.getByText("Spaces")).toBeTruthy();
    expect(screen.queryByText("Admin")).toBeNull();
  });

  it("marks the active section with aria-current=page", () => {
    render(<MobileTabBar navs={SAMPLE_NAVS} activePath="/w/test/pods" />);

    const podsLink = screen.getByText("Pods").closest("a");
    const convLink = screen.getByText("Conversations").closest("a");
    expect(podsLink?.getAttribute("aria-current")).toBe("page");
    expect(convLink?.getAttribute("aria-current")).toBeNull();
  });
});
