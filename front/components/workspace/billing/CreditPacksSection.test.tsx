import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreditPacksSection } from "./CreditPacksSection";

vi.mock("@uday-tt/sparkle", () => ({
  Button: ({
    label,
    disabled,
    onClick,
  }: {
    label: string;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onClick}>
      {label}
    </button>
  ),
  Page: {
    Vertical: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    H: ({ children }: { children: React.ReactNode }) => <h5>{children}</h5>,
    P: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  },
}));

const mockedUseWorkspace = vi.fn();
const mockedHasFeature = vi.fn();
vi.mock("@app/lib/auth/AuthContext", () => ({
  useWorkspace: () => mockedUseWorkspace(),
  useFeatureFlags: () => ({ hasFeature: mockedHasFeature }),
}));

const mockedNotifications: Array<{ title: string; type: string }> = [];
vi.mock("@app/hooks/useNotification", () => ({
  useSendNotification: () => (n: { title: string; type: string }) => {
    mockedNotifications.push(n);
  },
}));

const mockedPurchasePack = vi.fn();
vi.mock("@app/lib/swr/workspaces", () => ({
  useCreditPacks: () => ({
    packs: [
      {
        code: "PRO_PACK_30",
        name: "Pro Pack",
        description: "Pro tier for 30 days + $30 of credits",
        priceMicroUsd: 30_000_000,
        amountInrPaise: 249_900,
        creditMicroUsd: 30_000_000,
        planCode: "PRO_PLAN_30",
        durationDays: 30,
      },
    ],
  }),
  usePurchaseCreditPack: () => ({
    purchasePack: mockedPurchasePack,
  }),
  workspaceAuthContextUrl: (workspaceId: string) =>
    `swr://workspace/${workspaceId}`,
}));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate: vi.fn() }),
}));

const mockedClientFetch = vi.fn();
vi.mock("@app/lib/egress/client", () => ({
  clientFetch: (...args: Array<unknown>) => mockedClientFetch(...args),
}));

describe("CreditPacksSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedNotifications.length = 0;
    mockedUseWorkspace.mockReturnValue({ sId: "w_test" });
    mockedHasFeature.mockReturnValue(true);
    mockedPurchasePack.mockResolvedValue({
      status: "success",
      paymentId: "plink_test_1",
      paymentUrl: "https://rzp.io/i/plink_test_1",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders nothing when the feature flag is off", () => {
    mockedHasFeature.mockReturnValue(false);
    render(<CreditPacksSection />);
    expect(screen.queryByText("Prepaid packs")).toBeNull();
  });

  it("renders the catalog with the ₹ charge and the USD credits", () => {
    render(<CreditPacksSection />);
    expect(screen.getByText("Prepaid packs")).toBeTruthy();
    // ₹2,499 charge (INR display) ...
    expect(screen.getByText("₹2,499")).toBeTruthy();
    // ... and the USD credits line from the pack description.
    expect(
      screen.getByText(/Pro tier for 30 days \+ \$30 of credits/)
    ).toBeTruthy();
  });

  it("opens the hosted payment page (noopener) in a new tab on purchase", async () => {
    vi.useFakeTimers();
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    // The poll's first fetch never resolves to active within this test.
    mockedClientFetch.mockResolvedValue({ ok: false });

    render(<CreditPacksSection />);
    fireEvent.click(screen.getByText("Buy"));
    await vi.advanceTimersByTimeAsync(0);

    expect(openSpy).toHaveBeenCalledWith(
      "https://rzp.io/i/plink_test_1",
      "_blank",
      "noopener"
    );
    expect(mockedPurchasePack).toHaveBeenCalledWith("PRO_PACK_30");
    expect(mockedNotifications.map((n) => n.title)).toContain(
      "Complete your payment"
    );
  });

  it("activates when the status poll reports active", async () => {
    vi.useFakeTimers();
    vi.spyOn(window, "open").mockReturnValue(null);
    mockedClientFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ status: "active" }),
    });
    render(<CreditPacksSection />);
    fireEvent.click(screen.getByText("Buy"));

    await vi.advanceTimersByTimeAsync(2500);
    expect(mockedNotifications.map((n) => n.title)).toContain(
      "Pro Pack activated"
    );
    expect(mockedClientFetch).toHaveBeenCalledWith(
      "/api/w/w_test/credit-packs/status?paymentId=plink_test_1"
    );
  }, 10_000);

  it("surfaces a purchase error without opening anything", async () => {
    mockedPurchasePack.mockResolvedValue({
      status: "error",
      message: "Pack purchases are not enabled for this workspace.",
    });
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    render(<CreditPacksSection />);
    fireEvent.click(screen.getByText("Buy"));

    await waitFor(() => {
      expect(mockedNotifications.map((n) => n.title)).toContain(
        "Purchase failed"
      );
    });
    expect(openSpy).not.toHaveBeenCalled();
    expect(mockedClientFetch).not.toHaveBeenCalled();
  });

  it("falls back to 'Payment processing' when the poll window is exhausted", async () => {
    vi.useFakeTimers();
    vi.spyOn(window, "open").mockReturnValue(null);
    mockedClientFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ status: "pending" }),
    });

    render(<CreditPacksSection />);
    fireEvent.click(screen.getByText("Buy"));

    await vi.advanceTimersByTimeAsync(61_000);
    expect(mockedNotifications.map((n) => n.title)).toContain(
      "Payment processing"
    );
  }, 10_000);

  it("exits the poll with an honest failure when the purchase row is gone", async () => {
    vi.useFakeTimers();
    vi.spyOn(window, "open").mockReturnValue(null);
    mockedClientFetch.mockResolvedValue({ status: 404, ok: false });
    render(<CreditPacksSection />);
    fireEvent.click(screen.getByText("Buy"));

    await vi.advanceTimersByTimeAsync(7000);
    expect(mockedNotifications.map((n) => n.title)).toContain(
      "Payment not completed"
    );
  }, 10_000);
});
