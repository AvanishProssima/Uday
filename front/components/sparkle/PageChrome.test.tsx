import { SpaceSourceCard } from "@app/components/spaces/SpaceSourceCard";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Button,
  DataTable,
  Folder,
  Page,
  SearchInput,
  TooltipProvider,
} from "@uday-tt/sparkle";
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
    expect(subtitle.tagName).toBe("DIV");
    expect(subtitle.className).toContain("text-[15px]");

    const createBtn = screen.getByRole("button", { name: "Create" });
    expect(createBtn).toHaveAttribute("data-button-size", "sm");
    await user.click(createBtn);
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("renders Page.HeaderActions with single-source toolbar control styling", () => {
    const { container } = render(
      <Page.HeaderActions>
        <Button variant="outline" label="Space settings" />
      </Page.HeaderActions>
    );

    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("[&_[data-button-size='sm']]:h-9");
    expect(
      screen.getByRole("button", { name: "Space settings" })
    ).toBeVisible();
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
    const clearBtn = container.querySelector<HTMLButtonElement>(
      "button[data-button-size='xs']"
    );
    if (!clearBtn) {
      throw new Error("Expected clear button to be rendered");
    }
    await user.click(clearBtn);
    expect(input).toHaveValue("");

    expect(screen.getByRole("button", { name: "Batch edit" })).toHaveAttribute(
      "data-button-size",
      "sm"
    );
  });

  it("isolates nested button keyboard activation inside SpaceSourceCard", async () => {
    const onCardClick = vi.fn();
    const onNestedClick = vi.fn();
    const user = userEvent.setup();

    render(
      <TooltipProvider>
        <SpaceSourceCard
          label="Google Drive"
          icon={Folder}
          description="Shared files"
          syncStatus={<span>Synced</span>}
          usedBy={
            <button type="button" onClick={onNestedClick}>
              3 agents
            </button>
          }
          onClick={onCardClick}
        />
      </TooltipProvider>
    );

    const nestedBtn = screen.getByRole("button", { name: "3 agents" });
    nestedBtn.focus();
    await user.keyboard("{Enter}");
    expect(onNestedClick).toHaveBeenCalledOnce();
    expect(onCardClick).not.toHaveBeenCalled();

    const card = screen.getByRole("button", { name: /Google Drive/i });
    card.focus();
    await user.keyboard("{Enter}");
    expect(onCardClick).toHaveBeenCalledOnce();
  });

  it("renders DataTable.Head with a plain string child and column tooltip without throwing", () => {
    function HeadHarness() {
      const table = useReactTable({
        data: [{ usage: 1 }],
        columns: [
          {
            accessorKey: "usage",
            header: "Usage",
            meta: { tooltip: "Messages in last 30 days" },
          },
        ],
        getCoreRowModel: getCoreRowModel(),
      });
      const col = table.getAllColumns()[0];
      return (
        <TooltipProvider>
          <table>
            <thead>
              <tr>
                <DataTable.Head column={col}>Usage</DataTable.Head>
              </tr>
            </thead>
          </table>
        </TooltipProvider>
      );
    }

    render(<HeadHarness />);
    expect(screen.getByText("Usage")).toBeVisible();
  });
});
