import { PanelSearchRow } from "@app/components/navigation/PanelSearchRow";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const openMock = vi.fn();
const platformState = { isMac: true };

vi.mock("@app/components/command_palette/CommandPaletteContext", () => ({
  useCommandPalette: () => ({ open: openMock }),
}));

vi.mock("@app/hooks/useKeyboardShortcutLabel", () => ({
  useIsMac: () => platformState.isMac,
}));

describe("PanelSearchRow", () => {
  beforeEach(() => {
    platformState.isMac = true;
  });

  it("renders the search row with ⌘K hint chips on Mac", () => {
    render(<PanelSearchRow />);
    expect(screen.getByRole("button", { name: /search/i })).toBeVisible();
    expect(screen.getByText("⌘")).toBeVisible();
    expect(screen.getByText("K")).toBeVisible();
  });

  it("shows Ctrl K instead of ⌘K on non-Mac platforms", () => {
    platformState.isMac = false;
    render(<PanelSearchRow />);
    expect(screen.getByText("Ctrl")).toBeVisible();
    expect(screen.getByText("K")).toBeVisible();
    expect(screen.queryByText("⌘")).toBeNull();
  });

  it("opens the command palette on click", async () => {
    const user = userEvent.setup();
    render(<PanelSearchRow />);
    await user.click(screen.getByRole("button", { name: /search/i }));
    expect(openMock).toHaveBeenCalledOnce();
  });
});
