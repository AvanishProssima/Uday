import type { EnabledModelConfigurationType } from "@app/types/api/assistant/models";
import {
  GLM5_MODEL_CONFIG,
  GLM47_MODEL_CONFIG,
  GLM47FLASH_MODEL_CONFIG,
} from "@app/types/assistant/models/bedrock";
import {
  FIREWORKS_GLM5P3_MODEL_CONFIG,
  FIREWORKS_GLM5P3FLASH_MODEL_CONFIG,
} from "@app/types/assistant/models/fireworks";
import { GPT_5_6_TERRA_MODEL_CONFIG } from "@app/types/assistant/models/openai";
import { ZAI_GLM_5P3_MODEL_CONFIG } from "@app/types/assistant/models/zai";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type React from "react";
import { describe, expect, it, vi } from "vitest";

// Mock Sparkle dropdown primitives to render content inline (no portals),
// the established pattern in this repo (MentionDropdown.test.tsx).
vi.mock("@uday-tt/sparkle", () => {
  const Null: React.FC = () => null;
  const DropdownMenuItem: React.FC<{
    label?: string;
    icon?: React.ComponentType;
    endComponent?: React.ReactNode;
    children?: React.ReactNode;
    onClick?: () => void;
    onSelect?: (e: unknown) => void;
  }> = ({ label, icon: IconCmp, children }) => (
    <div data-testid="menu-item">
      {IconCmp ? <IconCmp /> : null}
      {label ?? children}
    </div>
  );
  const DropdownMenuLabel: React.FC<{ label?: string }> = ({ label }) => (
    <div data-testid="menu-label">{label}</div>
  );
  const DropdownMenuSubTrigger: React.FC<{
    label?: string;
    children?: React.ReactNode;
  }> = ({ label, children }) => (
    <div data-testid="submenu-trigger">{label ?? children}</div>
  );
  const DropdownMenuRadioItem: React.FC<{
    value?: string;
    icon?: React.ComponentType;
    label?: string;
    description?: string;
    children?: React.ReactNode;
  }> = ({ value, icon: IconCmp, label, description }) => (
    <div data-testid={`radio-${value}`} data-has-icon={IconCmp ? "yes" : "no"}>
      {IconCmp ? <IconCmp /> : null}
      <span>{label}</span>
      {description ? <span>{description}</span> : null}
    </div>
  );
  const passthrough: React.FC<{ children?: React.ReactNode }> = ({
    children,
  }) => <>{children}</>;
  const DropdownMenuRadioItemWithChildren = DropdownMenuRadioItem;
  void DropdownMenuRadioItemWithChildren;
  return {
    Check: Null,
    ChevronDown: Null,
    ChevronRight: Null,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuPortal: passthrough,
    DropdownMenuRadioGroup: passthrough,
    DropdownMenuRadioItem,
    DropdownMenuSub: passthrough,
    DropdownMenuSubContent: passthrough,
    DropdownMenuSubTrigger,
    Icon: Null,
  };
});

// The Z logo must be identifiable: mock the logo factory to emit a per-maker
// marker so tests can assert the Anant row carries NO logo.
vi.mock("@app/components/providers/types", () => ({
  getModelMakerLogo: (makerId: string) => {
    const Logo: React.FC = () => <div data-testid={`maker-logo-${makerId}`} />;
    return Logo;
  },
}));

vi.mock("@app/components/shared/RegionalFlag", () => ({
  RegionalFlag: () => null,
}));
vi.mock("@app/components/sparkle/ThemeContext", () => ({
  useTheme: () => ({ isDark: false }),
}));
vi.mock("@app/lib/auth/AuthContext", () => ({
  useAuth: () => ({ subscription: { plan: { isByok: false } } }),
  useFeatureFlags: () => ({ hasFeature: () => false }),
}));
vi.mock("@app/lib/auth/RegionContext", () => ({
  useRegionContext: () => ({ regionInfo: { name: "us-central1" } }),
}));
vi.mock("@app/lib/swr/useIsMobile", () => ({
  useIsMobile: () => false,
}));
vi.mock("react-hook-form", () => ({
  useController: () => ({
    field: { value: null, onChange: vi.fn() },
  }),
}));

import { ModelSelectionSubmenu } from "./ModelSelectionSubmenu";

const m = (
  config: typeof ZAI_GLM_5P3_MODEL_CONFIG
): EnabledModelConfigurationType =>
  ({ ...config, isSelectable: true }) as EnabledModelConfigurationType;

const MODELS: EnabledModelConfigurationType[] = [
  m(GPT_5_6_TERRA_MODEL_CONFIG), // best-performing section
  m(ZAI_GLM_5P3_MODEL_CONFIG), // UDAY Anant (Free) — maker zai
  m(GLM5_MODEL_CONFIG), // bedrock
  m(GLM47_MODEL_CONFIG), // bedrock
  m(GLM47FLASH_MODEL_CONFIG), // bedrock
  m(FIREWORKS_GLM5P3FLASH_MODEL_CONFIG), // fireworks
  m(FIREWORKS_GLM5P3_MODEL_CONFIG), // fireworks
];

describe("ModelSelectionSubmenu — UDAY Anant (Free) surface", () => {
  it("opens with the grilled requirements satisfied", async () => {
    const user = userEvent.setup();
    render(<ModelSelectionSubmenu models={MODELS} />);

    // Open the Custom model submenu (mocked primitives render content inline).
    await user.click(screen.getByText("Custom model"));

    // 1. The upstream keyword is gone from group labels.
    expect(screen.queryByText("From Z.ai")).toBeNull();

    // 2. Anant is a MODEL, not a brand group: no "From …" flyout trigger.
    expect(screen.queryByText("From UDAY Anant (Free)")).toBeNull();

    // 3. The model row itself is present, directly selectable, and LEADS the
    // Best performing list (operator directive: top of the list).
    expect(screen.getByText("UDAY Anant (Free)")).toBeInTheDocument();
    const anantRow = screen.getByTestId("radio-glm-5p3");
    expect(anantRow).toBeInTheDocument();
    const terraRow = screen.getByTestId("radio-gpt-5.6-terra");
    expect(
      anantRow.compareDocumentPosition(terraRow) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // 4. No zcode icon on the Anant row (nor anywhere for the zai maker).
    expect(anantRow.getAttribute("data-has-icon")).toBe("no");
    expect(screen.queryByTestId("maker-logo-zai")).toBeNull();

    // 5. Legacy GLM models are re-grouped to their serving providers; Anant
    // left the maker groups entirely (it lives in the best list now).
    expect(screen.getByText("From Bedrock")).toBeInTheDocument();
    expect(screen.getByText("From Fireworks")).toBeInTheDocument();
    // The only submenu triggers are the outer "Custom model" plus the real
    // provider groups — no Anant brand group.
    const groupTriggers = screen
      .getAllByTestId("submenu-trigger")
      .map((t) => t.textContent);
    expect(groupTriggers).toEqual([
      "Custom model",
      "From Bedrock",
      "From Fireworks",
    ]);

    // 6. Positive control: non-Anant makers keep their logos (bedrock rows
    // render inline through the mocked submenu), and the best-performing
    // section keeps its OpenAI logo.
    expect(screen.getAllByTestId("maker-logo-bedrock").length).toBeGreaterThan(
      0
    );
    expect(screen.getByTestId("maker-logo-openai")).toBeInTheDocument();
  });
});
