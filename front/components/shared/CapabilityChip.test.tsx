import { CapabilityChip } from "@app/components/shared/CapabilityChip";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Clock, TooltipProvider } from "@uday-tt/sparkle";
import { describe, expect, it, vi } from "vitest";

describe("CapabilityChip", () => {
  it("renders as an interactive chip: keyboard Enter opens, remove button is isolated", async () => {
    const onClick = vi.fn();
    const onRemove = vi.fn();
    const user = userEvent.setup();

    render(
      <CapabilityChip
        icon={Clock}
        label="Nightly sweep"
        onClick={onClick}
        onRemove={onRemove}
      />
    );

    const chip = screen.getByRole("button", { name: /^Nightly sweep/ });
    chip.focus();
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledOnce();

    await user.click(
      screen.getByRole("button", { name: "Remove Nightly sweep" })
    );
    expect(onRemove).toHaveBeenCalledOnce();
    expect(onClick).toHaveBeenCalledOnce(); // remove click must not bubble to the chip
  });

  it("renders as a static chip without a button role and without remove when onRemove is absent", () => {
    render(<CapabilityChip icon={Clock} label="Global space" />);
    expect(screen.getByText("Global space")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("wraps chips with a description in a tooltip", () => {
    render(
      <TooltipProvider>
        <CapabilityChip
          icon={Clock}
          label="Web session"
          description="Open and read live web pages."
          onClick={() => {}}
        />
      </TooltipProvider>
    );
    expect(screen.getByRole("button", { name: /Web session/ })).toBeVisible();
  });
});
