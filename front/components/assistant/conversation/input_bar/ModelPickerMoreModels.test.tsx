import type { ModelConfigurationType } from "@app/types/assistant/models/types";
import { GLM5_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";
import { ZAI_GLM_5P3_MODEL_CONFIG } from "@app/types/assistant/models/zai";
import { render, screen } from "@testing-library/react";
import type React from "react";
import { describe, expect, it, vi } from "vitest";

// Mock the row to expose the icon decision (the grilled requirement: NO zcode
// icon on the Anant model).
vi.mock(
  "@app/components/assistant/conversation/input_bar/ModelPickerModelRow",
  () => ({
    ModelPickerModelRow: ({
      model,
      icon,
    }: {
      model: ModelConfigurationType;
      icon?: React.ComponentType;
    }) => {
      const IconCmp = icon;
      return (
        <div
          data-testid={`row-${model.modelId}`}
          data-has-icon={icon ? "yes" : "no"}
        >
          {IconCmp ? <IconCmp /> : null}
          <span>{model.displayName}</span>
        </div>
      );
    },
  })
);

// Per-maker logo markers so group logos are identifiable.
vi.mock("@app/components/providers/types", () => ({
  getModelMakerLogo: (makerId: string) => {
    const Logo: React.FC = () => (
      <div data-testid={`maker-logo-${makerId}`} />
    );
    return Logo;
  },
}));

vi.mock("@app/components/sparkle/ThemeContext", () => ({
  useTheme: () => ({ isDark: false }),
}));

// Sparkle primitives render inline (repo pattern — MentionDropdown.test.tsx).
vi.mock("@uday-tt/sparkle", () => {
  const Null: React.FC = () => null;
  const DropdownMenuItem: React.FC<{
    label?: string;
    icon?: React.ComponentType;
    children?: React.ReactNode;
  }> = ({ label, icon: IconCmp }) => (
    <div data-testid="menu-item">
      {IconCmp ? <IconCmp /> : null}
      {label}
    </div>
  );
  const DropdownMenuSubTrigger: React.FC<{ children?: React.ReactNode }> = ({
    children,
  }) => <div data-testid="submenu-trigger">{children}</div>;
  const passthrough: React.FC<{ children?: React.ReactNode }> = ({
    children,
  }) => <>{children}</>;
  const Icon: React.FC<{ visual?: React.ComponentType }> = ({ visual: V }) =>
    V ? <V /> : null;
  return {
    Check: Null,
    ChevronDown: Null,
    ChevronRight: Null,
    DropdownMenuSearchbar: Null,
    DropdownMenuItem,
    DropdownMenuPortal: passthrough,
    DropdownMenuSub: passthrough,
    DropdownMenuSubContent: passthrough,
    DropdownMenuSubTrigger,
    Icon,
  };
});

import { ModelPickerMoreModels } from "./ModelPickerMoreModels";
import type { MakerGroup } from "./modelPickerUtils";

const anant = ZAI_GLM_5P3_MODEL_CONFIG;
const glm5 = GLM5_MODEL_CONFIG;

const GROUPS: MakerGroup[] = [
  { makerId: "zai", models: [anant] },
  { makerId: "bedrock", models: [glm5] },
];

const baseProps = {
  makerGroups: GROUPS,
  allModels: [anant, glm5],
  shown: {
    display: { kind: "tier", tierId: "standard" },
    toSend: undefined,
  } as never,
  agentDefault: {
    display: { kind: "tier", tierId: "standard" },
    toSend: undefined,
  } as never,
  canRevert: false,
  lockPremiumEfforts: false,
  search: "",
  onSearchChange: vi.fn(),
  isExpanded: true,
  onToggleExpanded: vi.fn(),
  expandedMaker: null,
  onToggleMaker: vi.fn(),
  onSelectModel: vi.fn(),
  onChangeEffort: vi.fn(),
  onRevert: vi.fn(),
  shouldBlockDismiss: () => false,
};

describe("ModelPickerMoreModels — UDAY Anant (Free) surface", () => {
  it("renders Anant as a flat row (no flyout, no logo) and keeps real groups", () => {
    render(<ModelPickerMoreModels {...baseProps} isWidthConstrained={false} />);

    // 1. Anant row is present, directly — no submenu hop needed.
    expect(screen.getByTestId("row-glm-5p3")).toBeInTheDocument();

    // 2. No zcode icon on the Anant row, and no zai group logo anywhere.
    expect(screen.getByTestId("row-glm-5p3").getAttribute("data-has-icon")).toBe(
      "no"
    );
    expect(screen.queryByTestId("maker-logo-zai")).toBeNull();

    // 3. No brand-group header for Anant (it is a model, not a provider):
    //    the only submenu trigger is Bedrock's.
    // The only brand-group trigger left is Bedrock ("More models" is the
    // expander row; Anant renders as a flat row, not a group).
    const triggers = screen
      .getAllByTestId("submenu-trigger")
      .filter((t) => t.textContent !== "More models");
    expect(triggers).toHaveLength(1);
    expect(triggers[0]!.textContent).toBe("Bedrock");
    expect(screen.getByTestId("maker-logo-bedrock")).toBeInTheDocument();
    expect(screen.queryByText("UDAY Anant Flash (Free)")).toBeNull();
  });

  it("keeps the no-logo rule in search results too", () => {
    render(
      <ModelPickerMoreModels
        {...baseProps}
        search="anant"
        isWidthConstrained={false}
      />
    );
    expect(screen.getByTestId("row-glm-5p3").getAttribute("data-has-icon")).toBe(
      "no"
    );
  });
});
