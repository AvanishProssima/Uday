import { PanelSearchRow } from "@app/components/navigation/PanelSearchRow";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const openMock = vi.fn();

vi.mock("@app/components/command_palette/CommandPaletteContext", () => ({
  useCommandPalette: () => ({ open: openMock }),
}));

describe("PanelSearchRow", () => {
  it("renders the search row with the ⌘K hint chips", () => {
    render(<PanelSearchRow />);
    expect(screen.getByRole("button", { name: /search/i })).toBeVisible();
    expect(screen.getByText("⌘")).toBeVisible();
    expect(screen.getByText("K")).toBeVisible();
  });

  it("opens the command palette on click", async () => {
    const user = userEvent.setup();
    render(<PanelSearchRow />);
    await user.click(screen.getByRole("button", { name: /search/i }));
    expect(openMock).toHaveBeenCalledOnce();
  });
});
