import type { AgentBuilderFormData } from "@app/components/agent_builder/AgentBuilderFormContext";
import { AgentBuilderTopBar } from "@app/components/agent_builder/AgentBuilderTopBar";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FormProvider, useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";

const routerPush = vi.fn();

vi.mock("@app/components/agent_builder/AgentBuilderContext", () => ({
  useAgentBuilderContext: () => ({ owner: { sId: "ws1" } }),
}));

vi.mock("@app/lib/platform", () => ({
  useAppRouter: () => ({
    push: routerPush,
  }),
}));

interface TopBarHarnessProps {
  name?: string;
  scope?: "visible" | "hidden";
  isDirty?: boolean;
  onCancel: () => void;
  onSave: () => void;
}

function TopBarHarness({
  name = "ireps-scout",
  scope = "visible",
  isDirty = false,
  onCancel,
  onSave,
}: TopBarHarnessProps) {
  const form = useForm<Pick<AgentBuilderFormData, "agentSettings">>({
    defaultValues: {
      agentSettings: {
        name,
        description: "",
        pictureUrl: "",
        scope,
        editors: [],
        slackProvider: null,
        slackChannels: [],
        tags: [],
      },
    },
  });

  return (
    <FormProvider {...form}>
      <AgentBuilderTopBar
        fallbackTitle="Edit agent"
        isDirty={isDirty}
        onCancel={onCancel}
        saveButtonProps={{
          label: "Save",
          variant: "highlight",
          onClick: onSave,
        }}
      />
    </FormProvider>
  );
}

describe("AgentBuilderTopBar", () => {
  it("renders breadcrumb, status chip, and calls Cancel and Save handlers", async () => {
    const onCancel = vi.fn();
    const onSave = vi.fn();
    const user = userEvent.setup();

    render(
      <TopBarHarness isDirty={false} onCancel={onCancel} onSave={onSave} />
    );

    expect(screen.getByText("ireps-scout")).toBeVisible();
    expect(screen.getByText("Published")).toBeVisible();
    expect(screen.queryByText("Unsaved changes")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Agents" }));
    expect(routerPush).toHaveBeenCalledOnce();
    expect(routerPush).toHaveBeenCalledWith("/w/ws1/builder/agents");
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("shows Unsaved changes indicator when form is dirty and hides it when clean", () => {
    const noop = vi.fn();
    const { rerender } = render(
      <TopBarHarness
        isDirty={true}
        scope="hidden"
        onCancel={noop}
        onSave={noop}
      />
    );

    expect(screen.getByText("Unsaved changes")).toBeVisible();
    expect(screen.getByText("Not published")).toBeVisible();

    rerender(
      <TopBarHarness
        isDirty={false}
        scope="hidden"
        onCancel={noop}
        onSave={noop}
      />
    );
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });
});
