import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, Page, SearchInput } from "@uday-tt/sparkle";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

describe("Page chrome (Stage 4a)", () => {
  it("renders Page.Header with title, 15px subtitle, and right-aligned actions", async () => {
    const onCreate = vi.fn();
    const user = userEvent.setup();

    render(
      <Page.Header
        title="Agents"
        description="The colleagues you have built."
        actions={
          <Button variant="highlight" label="Create" onClick={onCreate} />
        }
      />
    );

    expect(screen.getByRole("heading", { name: "Agents" })).toBeVisible();
    const subtitle = screen.getByText("The colleagues you have built.");
    expect(subtitle).toBeVisible();
    expect(subtitle.className).toContain("text-[15px]");

    const createBtn = screen.getByRole("button", { name: "Create" });
    expect(createBtn).toHaveAttribute("data-button-size", "sm");
    await user.click(createBtn);
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("renders Page.Toolbar with SearchInput (with clear) and toolbar buttons", async () => {
    const user = userEvent.setup();

    function Harness() {
      const [q, setQ] = useState("");
      return (
        <Page.Toolbar>
          <SearchInput
            name="search"
            placeholder="Search skills"
            value={q}
            onChange={setQ}
          />
          <Button variant="outline" label="Batch edit" />
        </Page.Toolbar>
      );
    }

    const { container } = render(<Harness />);
    const input = screen.getByPlaceholderText("Search skills");
    expect(container.querySelector("[data-input-field]")).toBeTruthy();

    await user.type(input, "tender");
    expect(input).toHaveValue("tender");

    // Clear button inside SearchInput stays xs so Page.Toolbar does not resize it to 36px.
    const clearBtn = container.querySelector(
      "button[data-button-size='xs']"
    ) as HTMLButtonElement | null;
    expect(clearBtn).toBeTruthy();
    await user.click(clearBtn!);
    expect(input).toHaveValue("");

    expect(screen.getByRole("button", { name: "Batch edit" })).toHaveAttribute(
      "data-button-size",
      "sm"
    );
  });
});
