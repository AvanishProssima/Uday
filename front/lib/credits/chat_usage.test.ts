import { Authenticator } from "@app/lib/auth";
import {
  debitChatUsageCredits,
  isChatBlockedByCredits,
} from "@app/lib/credits/chat_usage";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { FeatureFlagResource } from "@app/lib/resources/feature_flag_resource";
import { launchCreditAlertWorkflow } from "@app/temporal/credit_alerts/client";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@app/temporal/credit_alerts/client", () => ({
  launchCreditAlertWorkflow: vi.fn(async () => undefined),
}));

async function adminAuthFor(workspace: WorkspaceType) {
  return Authenticator.internalAdminForWorkspace(workspace.sId);
}

async function grantCredit(workspace: WorkspaceType, initialMicroUsd: number) {
  const auth = await adminAuthFor(workspace);
  await CreditResource.makeNew(auth, {
    type: "committed",
    initialAmountMicroUsd: initialMicroUsd,
    consumedAmountMicroUsd: 0,
    startDate: new Date(),
    expirationDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
  });
}

describe("debitChatUsageCredits", () => {
  let workspace: WorkspaceType;

  beforeEach(async () => {
    workspace = await WorkspaceFactory.basic();
  });

  it("is a no-op for workspaces without credits (no rows created)", async () => {
    const auth = await adminAuthFor(workspace);

    await debitChatUsageCredits(auth, {
      amountMicroUsd: 1_000_000,
      userMessageOrigin: "web",
    });

    const credits = await CreditResource.listActive(auth);
    expect(credits).toHaveLength(0);
  });

  it("debits chat usage from the wallet through the shared decrease path", async () => {
    await grantCredit(workspace, 5_000_000);
    const auth = await adminAuthFor(workspace);

    await debitChatUsageCredits(auth, {
      amountMicroUsd: 1_000_000,
      userMessageOrigin: "web",
    });

    expect(await CreditResource.getRemainingMicroUsd(auth)).toBe(4_000_000);
  });

  it("launches the low-balance alert when consumption crosses the 80% threshold", async () => {
    vi.mocked(launchCreditAlertWorkflow).mockClear();
    await grantCredit(workspace, 1_000_000);
    const auth = await adminAuthFor(workspace);

    // 90% of the wallet in one message.
    await debitChatUsageCredits(auth, {
      amountMicroUsd: 900_000,
      userMessageOrigin: "web",
    });

    expect(launchCreditAlertWorkflow).toHaveBeenCalledTimes(1);
  });

  it("does not alert below the threshold", async () => {
    vi.mocked(launchCreditAlertWorkflow).mockClear();
    await grantCredit(workspace, 1_000_000);
    const auth = await adminAuthFor(workspace);

    await debitChatUsageCredits(auth, {
      amountMicroUsd: 100_000,
      userMessageOrigin: "web",
    });

    expect(launchCreditAlertWorkflow).not.toHaveBeenCalled();
  });

  it("records over-consumption as an excess row once the wallet is empty", async () => {
    await grantCredit(workspace, 1_000_000);
    const auth = await adminAuthFor(workspace);

    await debitChatUsageCredits(auth, {
      amountMicroUsd: 3_000_000,
      userMessageOrigin: "web",
    });

    expect(await CreditResource.getRemainingMicroUsd(auth)).toBe(0);
    // Over-consumption is bookkept as excess credits in the current period.
    const excess = await CreditResource.sumExcessCreditsInPeriod(auth, {
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 60_000),
    });
    expect(excess).toBeGreaterThan(0);
  });
});

describe("isChatBlockedByCredits", () => {
  let workspace: WorkspaceType;

  beforeEach(async () => {
    workspace = await WorkspaceFactory.basic();
  });

  it("never blocks when the flag is off (default warn mode)", async () => {
    const auth = await adminAuthFor(workspace);
    // No credits at all — still not blocked.
    expect(await isChatBlockedByCredits(auth)).toBe(false);
  });

  it("does not block when the flag is on and credits remain", async () => {
    await grantCredit(workspace, 5_000_000);
    await FeatureFlagResource.enable(workspace, "chat_credit_enforcement");
    const auth = await adminAuthFor(workspace);

    expect(await isChatBlockedByCredits(auth)).toBe(false);
  });

  it("blocks when the flag is on and the wallet is exhausted", async () => {
    await FeatureFlagResource.enable(workspace, "chat_credit_enforcement");
    const auth = await adminAuthFor(workspace);

    expect(await isChatBlockedByCredits(auth)).toBe(true);
  });
});
