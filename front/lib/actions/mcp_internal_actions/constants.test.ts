/**
 * Internal MCP server availability snapshot test
 *
 * Compares INTERNAL_MCP_SERVERS against internal_mcp_server_availability.snapshot.json.
 *
 * Usage:
 * - Run tests: npm run test -- lib/actions/mcp_internal_actions/constants.test.ts
 * - Update snapshot: npm run test:update-internal-mcp-availability-snapshot
 */

import type { WhitelistableFeature } from "@app/types/shared/feature_flags";
import { describe, expect, it } from "vitest";
import type { InternalMCPServerNameType } from "./constants";

import {
  AVAILABLE_INTERNAL_MCP_SERVER_NAMES,
  getInternalMCPServerInfo,
  getInternalMCPServerToolArgumentsRequiringApproval,
  getInternalMCPServerToolDisplayLabels,
  INTERNAL_MCP_SERVERS,
  LEGACY_INTERNAL_MCP_SERVER_IDS,
  resolveInternalMCPServerToolStakeLevel,
} from "./constants";
import {
  collectInternalToolsByAvailability,
  loadInternalToolAvailabilitySnapshot,
  shouldUpdateInternalToolAvailabilitySnapshot,
  UPDATE_INTERNAL_MCP_AVAILABILITY_SNAPSHOT_COMMAND,
  validateInternalToolAvailabilitySnapshots,
  writeInternalToolAvailabilitySnapshot,
} from "./internal_mcp_server_availability_snapshots";

describe("INTERNAL_MCP_SERVERS", () => {
  it("should have unique IDs for all servers", () => {
    const ids = Object.values(INTERNAL_MCP_SERVERS).map((server) => server.id);
    const uniqueIds = new Set(ids);

    expect(ids.length).toBe(uniqueIds.size);
  });

  it("should not have any legacy servers", () => {
    const legacyServers = Object.values(INTERNAL_MCP_SERVERS).filter((server) =>
      LEGACY_INTERNAL_MCP_SERVER_IDS.includes(server.id)
    );
    expect(
      legacyServers.length,
      "Legacy servers should not be present in the INTERNAL_MCP_SERVERS object."
    ).toBe(0);
  });

  it("changing internal tool availability may require a migration", () => {
    const { auto: currentAuto, manual: currentManual } =
      collectInternalToolsByAvailability(INTERNAL_MCP_SERVERS);

    if (shouldUpdateInternalToolAvailabilitySnapshot()) {
      writeInternalToolAvailabilitySnapshot({
        auto: currentAuto,
        manual: currentManual,
      });
      return;
    }

    const { auto: previousAuto, manual: previousManual } =
      loadInternalToolAvailabilitySnapshot();

    const validation = validateInternalToolAvailabilitySnapshots({
      previousAuto,
      previousManual,
      currentAuto,
      currentManual,
    });

    expect(
      validation.ok,
      !validation.ok
        ? `${validation.message}\n\nTo update the snapshot:\n  ${UPDATE_INTERNAL_MCP_AVAILABILITY_SNAPSHOT_COMMAND}`
        : undefined
    ).toBe(true);
  });
});

describe("AVAILABLE_INTERNAL_MCP_SERVER_NAMES", () => {
  it("should contain unique server names", () => {
    const names = [...AVAILABLE_INTERNAL_MCP_SERVER_NAMES];
    const unique = [...new Set(names)];

    expect(names).toStrictEqual(unique);
  });
});

describe("registry version-skew guards (2026-09-15 incident)", () => {
  const UNKNOWN = "some_future_server" as InternalMCPServerNameType;

  it("getInternalMCPServerInfo returns a placeholder instead of throwing", () => {
    const info = getInternalMCPServerInfo(UNKNOWN);
    expect(info.version).toBe("0.0.0");
    expect(info.description).toContain("older");
  });

  it("tool lookup fallbacks never throw on unknown servers", () => {
    expect(
      getInternalMCPServerToolArgumentsRequiringApproval(UNKNOWN, "any")
    ).toBeUndefined();
    expect(getInternalMCPServerToolDisplayLabels(UNKNOWN)).toBeNull();
    expect(
      resolveInternalMCPServerToolStakeLevel(UNKNOWN, {
        configuredStakeLevel: "low",
      } as never)
    ).toBe("low");
  });
});

describe("web_session tools feature-flag gate (#206)", () => {
  const context = (featureFlags: WhitelistableFeature[]) => ({
    plan: { code: "dummy" } as never,
    featureFlags,
    isDeepDiveDisabled: false,
    isWorkspaceAnalyticsEnabled: false,
  });

  it("is restricted without the web_session_tools flag and open with it", () => {
    expect(INTERNAL_MCP_SERVERS.web_session.isRestricted(context([]))).toBe(
      true
    );
    expect(
      INTERNAL_MCP_SERVERS.web_session.isRestricted(
        context(["web_session_tools"])
      )
    ).toBe(false);
  });
});

describe("sandbox tools global kill-switch (DISABLE_SANDBOX_TOOLS)", () => {
  const unrestrictedContext = {
    plan: { code: "dummy" } as never,
    featureFlags: [],
    isDeepDiveDisabled: false,
    isWorkspaceAnalyticsEnabled: false,
  };

  it("leaves the sandbox server unrestricted when the switch is unset (default)", () => {
    // Must run BEFORE the switch-on test: EnvironmentConfig caches truthy
    // reads for the process lifetime, so an unset read is only observable
    // first.
    delete process.env.DISABLE_SANDBOX_TOOLS;
    expect(INTERNAL_MCP_SERVERS.sandbox.isRestricted(unrestrictedContext)).toBe(
      false
    );
    // sandbox_functions stays restricted by default (opt-in via its
    // feature flag) — the kill-switch only ever RESTRICTS, never enables.
    expect(
      INTERNAL_MCP_SERVERS.sandbox_functions.isRestricted(unrestrictedContext)
    ).toBe(true);
  });

  it("restricts the sandbox and sandbox_functions servers when the switch is set", () => {
    process.env.DISABLE_SANDBOX_TOOLS = "true";
    expect(INTERNAL_MCP_SERVERS.sandbox.isRestricted(unrestrictedContext)).toBe(
      true
    );
    expect(
      INTERNAL_MCP_SERVERS.sandbox_functions.isRestricted(unrestrictedContext)
    ).toBe(true);
    delete process.env.DISABLE_SANDBOX_TOOLS;
  });
});
