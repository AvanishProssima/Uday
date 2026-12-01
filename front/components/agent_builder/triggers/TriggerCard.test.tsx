import type { AgentBuilderScheduleTriggerType } from "@app/components/agent_builder/AgentBuilderFormContext";
import { TriggerCard } from "@app/components/agent_builder/triggers/TriggerCard";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@uday-tt/sparkle";
import { describe, expect, it, vi } from "vitest";

vi.mock("@app/components/agent_builder/AgentBuilderContext", () => ({
  useAgentBuilderContext: () => ({ isAdmin: true }),
}));

vi.mock("@app/lib/auth/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1 } }),
}));

describe("TriggerCard", () => {
  it("shows Managed by editorName even when schedule description is empty and exposes accessible remove button", async () => {
    const onEdit = vi.fn();
    const onRemove = vi.fn();
    const user = userEvent.setup();

    const trigger: AgentBuilderScheduleTriggerType = {
      sId: "trg_1",
      status: "enabled",
      name: "Nightly sweep",
      kind: "schedule",
      customPrompt: null,
      naturalLanguageDescription: null,
      configuration: {
        type: "cron",
        cron: "not-a-valid-cron",
        timezone: "Asia/Kolkata",
      },
      editor: 1,
      editorName: "Avanish Upadhyay",
    };

    render(
      <TooltipProvider>
        <TriggerCard
          trigger={trigger}
          webhookSourceView={undefined}
          onEdit={onEdit}
          onRemove={onRemove}
        />
      </TooltipProvider>
    );

    expect(screen.getByText(/Managed by Avanish Upadhyay/)).toBeVisible();

    const removeBtn = screen.getByRole("button", {
      name: "Remove Nightly sweep",
    });
    removeBtn.focus();
    await user.keyboard("{Enter}");
    expect(onRemove).toHaveBeenCalledOnce();
    expect(onEdit).not.toHaveBeenCalled();

    const row = screen.getByRole("button", { name: /^Nightly sweep/i });
    row.focus();
    await user.keyboard("{Enter}");
    expect(onEdit).toHaveBeenCalledOnce();
  });
});
