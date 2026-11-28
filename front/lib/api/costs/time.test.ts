import { describe, expect, it } from "vitest";

import {
  addDays,
  diffDays,
  formatUtcDay,
  listDays,
  monthStartDay,
  parseUtcDay,
} from "./time";

describe("cost dashboard day arithmetic", () => {
  it("formats a UTC day", () => {
    // 2026-12-31T22:30Z is still the 31st in UTC even where it is already January.
    expect(formatUtcDay(new Date("2026-12-31T22:30:00.000Z"))).toBe(
      "2026-12-31"
    );
    expect(formatUtcDay(new Date("2027-01-01T00:30:00.000Z"))).toBe(
      "2027-01-01"
    );
  });

  it("parses a day to UTC midnight", () => {
    expect(parseUtcDay("2026-11-27").toISOString()).toBe(
      "2026-11-27T00:00:00.000Z"
    );
  });

  it("adds and subtracts days across month and year ends", () => {
    expect(addDays("2026-11-27", 3)).toBe("2026-11-30");
    expect(addDays("2026-11-28", 3)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("measures whole days between two days", () => {
    expect(diffDays("2026-11-01", "2026-11-30")).toBe(29);
    expect(diffDays("2026-11-30", "2026-11-01")).toBe(-29);
    expect(diffDays("2026-11-27", "2026-11-27")).toBe(0);
  });

  it("lists every day of a range, both ends included", () => {
    expect(listDays("2026-02-27", "2026-03-02")).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
      "2026-03-02",
    ]);
    expect(listDays("2026-11-27", "2026-11-27")).toEqual(["2026-11-27"]);
  });

  it("finds the first day of a month from any day in it", () => {
    expect(monthStartDay("2026-11-27")).toBe("2026-11-01");
    expect(monthStartDay("2026-02-28")).toBe("2026-02-01");
  });
});
