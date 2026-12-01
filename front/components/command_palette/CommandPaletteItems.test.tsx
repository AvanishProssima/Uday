// @vitest-environment jsdom

import {
  ItemEmptyState,
  ItemRow,
  ItemTitle,
  KeyboardHints,
} from "@app/components/command_palette/CommandPaletteItems";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

function lastClassOf(element: HTMLElement): string {
  return element.getAttribute("class") ?? "";
}

describe("ItemRow", () => {
  it("applies the selected treatment (bg-selected text-highlight) when selected", () => {
    const { container, rerender } = render(
      <ItemRow isSelected onClick={() => {}} onMouseMove={() => {}}>
        agent-name
      </ItemRow>
    );
    const row = container.firstElementChild as HTMLElement;
    const classes = lastClassOf(row);
    expect(classes).toContain("bg-selected");
    expect(classes).toContain("text-highlight");
    expect(classes).not.toContain("hover:bg-hover");

    rerender(
      <ItemRow isSelected={false} onClick={() => {}} onMouseMove={() => {}}>
        agent-name
      </ItemRow>
    );
    const unselected = lastClassOf(row);
    expect(unselected).not.toContain("bg-selected");
    expect(unselected).toContain("hover:bg-hover");
  });

  it("keeps the 46px deck row height and r10 radius", () => {
    const { container } = render(
      <ItemRow isSelected onClick={() => {}} onMouseMove={() => {}}>
        agent-name
      </ItemRow>
    );
    const classes = lastClassOf(container.firstElementChild as HTMLElement);
    expect(classes).toContain("h-[46px]");
    expect(classes).toContain("rounded-[10px]");
  });
});

describe("ItemTitle", () => {
  it("renders the 11.5px uppercase tracked group header", () => {
    render(<ItemTitle>Agents</ItemTitle>);
    const el = screen.getByText("Agents");
    const classes = lastClassOf(el);
    expect(classes).toContain("text-[11.5px]");
    expect(classes).toContain("uppercase");
    expect(classes).toContain("tracking-[0.05em]");
  });
});

describe("KeyboardHints", () => {
  it("renders exactly the hints it is given — no unbound keys advertised", () => {
    const hints = [
      { keys: ["↑", "↓"], label: "Navigate" },
      { keys: ["↵"], label: "Select" },
      { keys: ["Esc"], label: "Close" },
    ];
    render(<KeyboardHints hints={hints} />);
    for (const hint of hints) {
      expect(screen.getByText(hint.label)).toBeTruthy();
      for (const key of hint.keys) {
        expect(screen.getByText(key)).toBeTruthy();
      }
    }
    // Footer chrome: 44px (h-11) height class per the deck.
    const footer = screen.getByText("Navigate").closest("div");
    expect(lastClassOf(footer?.parentElement as HTMLElement)).toContain("h-11");
  });
});

describe("ItemEmptyState", () => {
  it("renders its children", () => {
    render(<ItemEmptyState>No results</ItemEmptyState>);
    expect(screen.getByText("No results")).toBeTruthy();
  });
});
