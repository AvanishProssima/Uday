import type { TabAppLayoutNavigation } from "@app/components/navigation/config";
import { NavigationRail } from "@app/components/navigation/NavigationRail";
import type { WorkspaceType } from "@app/types/user";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const openCommandPaletteMock = vi.fn();
const setIsNavigationBarOpenMock = vi.fn();
const pushMock = vi.fn();

let isNavigationBarOpenMock = true;
let fullScreenHashMock: string | null = null;

vi.mock("@app/components/command_palette/CommandPaletteContext", () => ({
  useCommandPalette: () => ({ open: openCommandPaletteMock }),
}));

vi.mock("@app/components/navigation/DesktopNavigationContext", () => ({
  useDesktopNavigation: () => ({
    isNavigationBarOpen: isNavigationBarOpenMock,
    setIsNavigationBarOpen: setIsNavigationBarOpenMock,
  }),
}));

vi.mock("@app/lib/platform", () => ({
  useAppRouter: () => ({
    isReady: true,
    pathname: "/w/ws1/conversation/new",
    push: pushMock,
  }),
}));

vi.mock("@app/hooks/useHashParams", () => ({
  useHashParam: () => [fullScreenHashMock, vi.fn()],
}));

vi.mock("@app/components/UdayBrand", () => ({
  UdayLogoSquare: () => <div aria-label="brand" />,
}));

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

const navs: TabAppLayoutNavigation[] = [
  {
    id: "conversations",
    label: "Conversations",
    href: "/w/ws1/conversation/new",
    icon: () => null,
    sizing: "hug",
    isCurrent: (route: string) => route.startsWith("/w/ws1/conversation"),
  },
];

describe("NavigationRail", () => {
  beforeEach(() => {
    fullScreenHashMock = null;
    isNavigationBarOpenMock = true;
  });

  it("renders the rail with the panel toggle when not fullscreen", () => {
    render(<NavigationRail owner={owner} navs={navs} />);
    expect(screen.getByRole("navigation")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Collapse sidebar" })
    ).toBeTruthy();
  });

  it("renders nothing in fullscreen (rail and toggle hidden, as pre-1b)", () => {
    fullScreenHashMock = "true";
    render(<NavigationRail owner={owner} navs={navs} />);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Collapse sidebar" })
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Open sidebar" })).toBeNull();
  });
});
