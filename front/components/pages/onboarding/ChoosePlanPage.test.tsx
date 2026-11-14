import { fireEvent, render, screen } from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChoosePlanPage } from "./ChoosePlanPage";

const pushMock = vi.fn();
const chooseFreeFetchMock = vi.fn();
const buyPackMock = vi.fn();

let packsEnabled = true;

vi.mock("@app/lib/auth/AuthContext", () => ({
  useAuth: () => ({
    workspace: { sId: "ws-1" },
    user: { sId: "user-1" },
  }),
  useFeatureFlags: () => ({
    hasFeature: (flag: string) =>
      flag === "prepaid_packs_razorpay" && packsEnabled,
  }),
}));

vi.mock("@app/lib/client/credit_packs", () => ({
  usePackPurchaseAndActivation: () => ({
    busyPack: null,
    buyPack: buyPackMock,
  }),
}));

vi.mock("@app/lib/client/utils", () => ({
  useSubmitFunction: (fn: () => Promise<void>) => ({
    submit: fn,
    isSubmitting: false,
  }),
}));

vi.mock("@app/lib/egress/client", () => ({
  clientFetch: (...args: unknown[]) => chooseFreeFetchMock(...args),
}));

vi.mock("@app/lib/platform", () => ({
  useAppRouter: () => ({ push: pushMock }),
  useSearchParam: (name: string) =>
    new URLSearchParams(window.location.search).get(name),
}));

vi.mock("@app/lib/swr/user", () => ({
  useUser: () => ({ user: { sId: "user-1", name: "Test" } }),
}));

vi.mock("@app/lib/swr/workspaces", () => ({
  useCreditPacks: () => ({
    packs: [
      {
        code: "PRO_PACK_30",
        name: "Pro Pack",
        description: "Pro tier for 30 days + $30 of credits",
        amountInrPaise: 249_900,
        creditMicroUsd: 30_000_000,
        planCode: "PRO_PLAN_30",
        durationDays: 30,
      },
      {
        code: "MAX_PACK_120",
        name: "Max Pack",
        description: "Max tier for 30 days + $120 of credits",
        amountInrPaise: 999_900,
        creditMicroUsd: 120_000_000,
        planCode: "PRO_PLAN_120",
        durationDays: 30,
      },
    ],
  }),
}));

vi.mock("@app/hooks/useNotification", () => ({
  useSendNotification: () => vi.fn(),
}));

vi.mock("@app/components/UserMenu", () => ({
  UserMenu: () => null,
}));

// Minimal PlanCard stand-in: surface the data the assertions care about.
vi.mock("@app/components/pages/onboarding/SubscriptionPlans", () => ({
  PlanCard: ({
    name,
    credits,
    action,
  }: {
    name: string;
    credits: string;
    action: React.ReactNode;
  }) => (
    <div data-testid={`plan-card-${name.toLowerCase()}`}>
      <div>{name}</div>
      <div>{credits}</div>
      {action}
    </div>
  ),
}));

vi.mock("@uday-tt/sparkle", () => ({
  BarHeader: () => null,
  Button: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  LayerSingle: () => null,
  LayersTwo01: () => null,
  LayersThree01: () => null,
}));

describe("ChoosePlanPage", () => {
  beforeEach(() => {
    packsEnabled = true;
    pushMock.mockClear();
    chooseFreeFetchMock.mockReset();
    buyPackMock.mockClear();
    chooseFreeFetchMock.mockResolvedValue({ ok: true });
    window.history.replaceState(null, "", "/w/ws-1/choose-plan");
  });

  it("renders Free plus the catalog-priced Pro and Max cards", () => {
    render(<ChoosePlanPage />);

    expect(screen.getByText("Start Free")).not.toBeNull();
    expect(screen.getByText("Get Pro")).not.toBeNull();
    expect(screen.getByText("Get Max")).not.toBeNull();
    // Prices come from the pack catalog, not hardcoded cards.
    expect(screen.getByText("₹2,499")).not.toBeNull();
    expect(screen.getByText("₹9,999")).not.toBeNull();
  });

  it("falls back to Free-only when the Razorpay flag is off", () => {
    packsEnabled = false;
    render(<ChoosePlanPage />);

    expect(screen.getByText("Start Free")).not.toBeNull();
    expect(screen.queryByText("Get Pro")).toBeNull();
    expect(screen.queryByText("Get Max")).toBeNull();
    expect(screen.getByText(/Paid plans are coming soon/)).not.toBeNull();
  });

  it("Start Free calls the choose-free endpoint and enters the workspace", async () => {
    render(<ChoosePlanPage />);

    await fireEvent.click(screen.getByText("Start Free"));

    expect(chooseFreeFetchMock).toHaveBeenCalledWith(
      "/api/w/ws-1/subscriptions/choose-free",
      expect.objectContaining({ method: "POST" })
    );
    // No welcome param on the lapsed/default path: straight to the product.
    expect(pushMock).toHaveBeenCalledWith("/w/ws-1/conversation/new");
  });

  it("first-login arrivals are routed on to the profile wizard", async () => {
    window.history.replaceState(null, "", "/w/ws-1/choose-plan?welcome=1");
    render(<ChoosePlanPage />);

    await fireEvent.click(screen.getByText("Start Free"));

    expect(pushMock).toHaveBeenCalledWith("/w/ws-1/welcome");
  });

  it("buying a pack goes through the shared Razorpay purchase flow", async () => {
    render(<ChoosePlanPage />);

    await fireEvent.click(screen.getByText("Get Max"));

    expect(buyPackMock).toHaveBeenCalledWith("MAX_PACK_120", "Max Pack");
  });
});
