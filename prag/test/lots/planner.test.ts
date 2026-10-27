import { describe, expect, it } from "vitest";

import {
  planFromPhases,
  rmpuToSets,
  rePlan,
  setsToRmpu,
  type CurrentLot,
} from "../../src/lots/planner.js";

describe("unit normalization", () => {
  it("Type 1 sets carry 2 RMPUs, Type 2 sets carry 1", () => {
    expect(setsToRmpu(5, 1)).toBe(10);
    expect(setsToRmpu(5, 2)).toBe(5);
    expect(rmpuToSets(10, 1)).toBe(5);
    expect(rmpuToSets(10, 2)).toBe(10);
  });

  it("returns null for quantities that do not divide into sets", () => {
    expect(rmpuToSets(7, 1)).toBeNull();
  });
});

describe("planFromPhases", () => {
  it("builds seq-ordered lots from a phased schedule", () => {
    const result = planFromPhases(100, [
      { quantityRmpu: 10, endDate: "2026-12-31" },
      { quantityRmpu: 90 },
    ]);
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.lots).toEqual([
        {
          seq: 1,
          quantityRmpu: 10,
          startDate: undefined,
          endDate: "2026-12-31",
        },
        { seq: 2, quantityRmpu: 90, startDate: undefined, endDate: undefined },
      ]);
      expect(result.value.totalQuantityRmpu).toBe(100);
    }
  });

  it("rejects a schedule that does not conserve the PO quantity", () => {
    const result = planFromPhases(100, [
      { quantityRmpu: 10 },
      { quantityRmpu: 80 },
    ]);
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.code).toBe("conservation_violation");
    }
  });

  it("rejects empty schedules and non-positive quantities", () => {
    expect(planFromPhases(10, []).isErr()).toBe(true);
    expect(planFromPhases(10, [{ quantityRmpu: 0 }]).isErr()).toBe(true);
    expect(planFromPhases(10, [{ quantityRmpu: 2.5 }]).isErr()).toBe(true);
  });
});

describe("rePlan — the MA amendment scenario", () => {
  // The operator's golden example: PO for 100. MA1 splits delivery
  // 10 by Dec + 90 later. MA2 then revises to 10 by Dec, 10 next, 80 after.
  const afterMa1: CurrentLot[] = [
    { lotId: 1, seq: 1, quantityRmpu: 10, endDate: "2026-12-31" },
    { lotId: 2, seq: 2, quantityRmpu: 90 },
  ];

  it("MA1: 100 → Lot1:10 + Lot2:90", () => {
    const result = planFromPhases(100, [
      { quantityRmpu: 10, endDate: "2026-12-31" },
      { quantityRmpu: 90 },
    ]);
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.lots.map((l) => [l.seq, l.quantityRmpu])).toEqual([
        [1, 10],
        [2, 90],
      ]);
    }
  });

  it("MA2: updates Lot2 90→10 and creates Lot3:80", () => {
    const result = rePlan(
      afterMa1,
      [
        { quantityRmpu: 10, endDate: "2026-12-31" },
        { quantityRmpu: 10 },
        { quantityRmpu: 80 },
      ],
      100
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.editScript).toEqual([
        {
          op: "update",
          lotId: 2,
          seq: 2,
          changes: { quantityRmpu: 10 },
        },
        {
          op: "create",
          spec: {
            seq: 3,
            quantityRmpu: 80,
            startDate: undefined,
            endDate: undefined,
          },
        },
      ]);
    }
  });

  it("cancels leftover lots when the MA reduces to fewer phases", () => {
    const result = rePlan(
      [
        { lotId: 1, seq: 1, quantityRmpu: 10 },
        { lotId: 2, seq: 2, quantityRmpu: 90 },
      ],
      [{ quantityRmpu: 100, endDate: "2027-03-31" }],
      100
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.editScript).toEqual([
        {
          op: "update",
          lotId: 1,
          seq: 1,
          changes: { quantityRmpu: 100, endDate: "2027-03-31" },
        },
        { op: "cancel", lotId: 2, seq: 2 },
      ]);
    }
  });

  it("pairs by seq VALUE, so a cancelled lot's gap cannot corrupt the script", () => {
    // seq2 was cancelled by an earlier MA; only seq1 and seq3 are live.
    const result = rePlan(
      [
        { lotId: 1, seq: 1, quantityRmpu: 10 },
        { lotId: 3, seq: 3, quantityRmpu: 90 },
      ],
      [
        { quantityRmpu: 10, endDate: "2026-12-31" },
        { quantityRmpu: 10 },
        { quantityRmpu: 80 },
      ],
      100
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      // seq3 must receive the 80 target (not the 10), and seq2 is created.
      // Phase 1 also gains the endDate the current seq-1 lot lacks.
      expect(result.value.editScript).toEqual([
        {
          op: "update",
          lotId: 1,
          seq: 1,
          changes: { endDate: "2026-12-31" },
        },
        {
          op: "create",
          spec: {
            seq: 2,
            quantityRmpu: 10,
            startDate: undefined,
            endDate: undefined,
          },
        },
        {
          op: "update",
          lotId: 3,
          seq: 3,
          changes: { quantityRmpu: 80 },
        },
      ]);
    }
  });

  it("returns an empty script when the MA changes nothing", () => {
    const result = rePlan(
      afterMa1,
      [{ quantityRmpu: 10, endDate: "2026-12-31" }, { quantityRmpu: 90 }],
      100
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.editScript).toEqual([]);
    }
  });

  it("enforces conservation against the amended PO quantity", () => {
    const result = rePlan(
      afterMa1,
      [{ quantityRmpu: 10 }, { quantityRmpu: 10 }, { quantityRmpu: 70 }],
      100
    );
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.code).toBe("conservation_violation");
    }
  });

  it("accepts a reduced amended total when the MA amends the quantity", () => {
    // The MA amended the PO quantity itself to 20: phases 10+10 conserve, so
    // Lot2 shrinks 90→10 and nothing cancels (2 phases, 2 lots).
    const result = rePlan(
      afterMa1,
      [{ quantityRmpu: 10, endDate: "2026-12-31" }, { quantityRmpu: 10 }],
      20
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.editScript).toEqual([
        { op: "update", lotId: 2, seq: 2, changes: { quantityRmpu: 10 } },
      ]);
    }
  });
});
