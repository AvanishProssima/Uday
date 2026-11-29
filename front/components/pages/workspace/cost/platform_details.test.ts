import { describeDetails } from "@app/components/pages/workspace/cost/platform_details";
import type { CostDashboardPlatform } from "@app/lib/api/costs/types";

import type { CostPlatformIdType } from "@app/types/cost";
import { describe, expect, it } from "vitest";

function platform(
  id: CostPlatformIdType,
  details: CostDashboardPlatform["details"]
): CostDashboardPlatform {
  return {
    id,
    label: id,
    kind: "api",
    category: "cloud",
    note: "",
    envVar: null,
    countsTowardTotal: false,
    status: "usage_only",
    periodMicroUsd: null,
    monthMicroUsd: null,
    quota: null,
    details,
    error: null,
    asOfDay: "2026-11-28",
  };
}

describe("describeDetails", () => {
  it("reports a browserless read whose shape was not recognized, with the kept payload", () => {
    const facts = describeDetails(
      platform("browserless", {
        shapeRecognized: false,
        default: true,
        concurrent: false,
        expiry: "2026-12-01",
      })
    );

    const text = facts.join(" · ");
    expect(text).toMatch(/shape not recognized/i);
    // The sanitized payload the adapter kept is what makes the unknown
    // inspectable: its fields preview inline.
    expect(text).toContain("default: true");
    expect(text).toContain("expiry: 2026-12-01");
  });

  it("adds no facts for a browserless read that produced a quota", () => {
    // A recognized read renders through the quota bar; the details line
    // must not duplicate it.
    const facts = describeDetails(platform("browserless", { consumed: 1_234 }));

    expect(facts).toEqual([]);
  });

  it("truncates a long unrecognized payload preview instead of flooding the row", () => {
    const wide: Record<string, string | number | boolean | null> = {
      shapeRecognized: false,
    };
    for (let i = 0; i < 10; i++) {
      wide[`attribute${i}`] = `x`.repeat(60);
    }
    const facts = describeDetails(platform("browserless", wide));

    const preview = facts.find((fact) =>
      fact.startsWith("Payload kept for inspection:")
    );
    expect(preview).toBeDefined();
    // Bounded: at most 6 fields and the 240-character cap, plus the
    // ellipsis that marks the cut.
    expect(preview?.length ?? 0).toBeLessThanOrEqual(
      "Payload kept for inspection: ".length + 240 + 1
    );
    expect(preview?.endsWith("…")).toBe(true);
  });

  it("states the AWS account split for the period", () => {
    const facts = describeDetails(
      platform("aws", {
        udayUsageMicroUsd: 911_000_000,
        otherAccountsUsageMicroUsd: 1_400_000,
      })
    );

    expect(facts).toHaveLength(1);
    expect(facts[0]).toContain("$911");
    expect(facts[0]).toContain("$1.4");
  });

  it("adds no facts for manual platforms", () => {
    expect(describeDetails(platform("hostinger", { entered: true }))).toEqual(
      []
    );
  });
});
