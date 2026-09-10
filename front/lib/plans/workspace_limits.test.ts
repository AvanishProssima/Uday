import { PRO_PLAN_120_CODE } from "@app/lib/plans/plan_codes";
import {
  highestWorkspaceCountTier,
  maxWorkspacesForTier,
  WORKSPACE_COUNT_LIMITS,
  workspaceCountTierForPlanCode,
  workspaceCountTierForSeatType,
} from "@app/lib/plans/workspace_limits";
import { describe, expect, it } from "vitest";

describe("workspaceCountTierForSeatType", () => {
  it("maps the free/base seats and missing values to the free tier", () => {
    expect(workspaceCountTierForSeatType(null)).toBe("free");
    expect(workspaceCountTierForSeatType(undefined)).toBe("free");
    expect(workspaceCountTierForSeatType("none")).toBe("free");
    expect(workspaceCountTierForSeatType("free")).toBe("free");
    expect(workspaceCountTierForSeatType("garbage")).toBe("free");
  });

  it("maps the pro seat variants (the $30/mo tier) to pro", () => {
    expect(workspaceCountTierForSeatType("pro")).toBe("pro");
    expect(workspaceCountTierForSeatType("pro_yearly")).toBe("pro");
  });

  it("maps the max and platform seat variants (the $120/mo tier) to max", () => {
    expect(workspaceCountTierForSeatType("max")).toBe("max");
    expect(workspaceCountTierForSeatType("max_yearly")).toBe("max");
    expect(workspaceCountTierForSeatType("workspace")).toBe("max");
    expect(workspaceCountTierForSeatType("workspace_yearly")).toBe("max");
  });
});

describe("workspaceCountTierForPlanCode", () => {
  it("maps missing and free plans to the free tier", () => {
    expect(workspaceCountTierForPlanCode(null)).toBe("free");
    expect(workspaceCountTierForPlanCode(undefined)).toBe("free");
    expect(workspaceCountTierForPlanCode("FREE_NO_PLAN")).toBe("free");
    expect(workspaceCountTierForPlanCode("FREE_UPGRADED_PLAN")).toBe("free");
    expect(workspaceCountTierForPlanCode("CP_FREE_PLAN")).toBe("free");
    expect(workspaceCountTierForPlanCode("CP_BUSINESS_PLAN")).toBe("free");
  });

  it("maps the PRO family (the $30/mo tier) to pro", () => {
    expect(workspaceCountTierForPlanCode("PRO_PLAN_SEAT_29")).toBe("pro");
    expect(workspaceCountTierForPlanCode("PRO_PLAN_SEAT_39")).toBe("pro");
    expect(workspaceCountTierForPlanCode("PRO_PLAN_LARGE_FILES")).toBe("pro");
  });

  it("maps PRO_PLAN_120 (the $120/mo tier) and enterprise plans to max", () => {
    expect(workspaceCountTierForPlanCode(PRO_PLAN_120_CODE)).toBe("max");
    expect(workspaceCountTierForPlanCode("ENT_CUSTOM")).toBe("max");
    expect(workspaceCountTierForPlanCode("CP_ENT_DEFAULT_PLAN")).toBe("max");
  });
});

describe("highestWorkspaceCountTier", () => {
  it("returns free for an empty set", () => {
    expect(highestWorkspaceCountTier([])).toBe("free");
  });

  it("returns the highest tier across signals", () => {
    expect(highestWorkspaceCountTier(["free", "pro", "max"])).toBe("max");
    expect(highestWorkspaceCountTier(["pro", "free"])).toBe("pro");
    expect(highestWorkspaceCountTier(["max", "pro"])).toBe("max");
  });
});

describe("WORKSPACE_COUNT_LIMITS", () => {
  it("encodes the product decision: 1 free, 2 for $30/mo, 10 for $120/mo", () => {
    expect(WORKSPACE_COUNT_LIMITS.free).toBe(1);
    expect(WORKSPACE_COUNT_LIMITS.pro).toBe(2);
    expect(WORKSPACE_COUNT_LIMITS.max).toBe(10);
    expect(maxWorkspacesForTier("free")).toBe(1);
    expect(maxWorkspacesForTier("pro")).toBe(2);
    expect(maxWorkspacesForTier("max")).toBe(10);
  });
});
