import type { CostCollectionSourceResultType } from "@app/types/cost";
import { describe, expect, it } from "vitest";

import {
  COST_BACKFILL_DAYS,
  COST_REFRESH_DAYS,
  computeCollectionWindow,
  computeRunStatus,
} from "./collector";

describe("computeCollectionWindow", () => {
  it("backfills on the first run, before any fact exists", () => {
    const window = computeCollectionWindow({
      todayDay: "2026-11-28",
      latestFactDay: null,
    });

    expect(window).toEqual({
      startDay: "2026-09-27",
      endDayExclusive: "2026-11-28",
      isBackfill: true,
    });
  });

  it("re-reads only the last few days on a routine run, never the day in progress", () => {
    const window = computeCollectionWindow({
      todayDay: "2026-11-28",
      latestFactDay: "2026-11-27",
    });

    expect(window).toEqual({
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-28",
      isBackfill: false,
    });
  });

  it("stays a routine refresh when the newest fact is one day behind", () => {
    const window = computeCollectionWindow({
      todayDay: "2026-11-28",
      latestFactDay: "2026-11-26",
    });

    expect(window).toEqual({
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-28",
      isBackfill: false,
    });
  });

  it("catches up over a gap in a single read", () => {
    // The collector last stored facts through the 25th and next runs on the
    // 28th: the read resumes the day before the newest fact.
    const window = computeCollectionWindow({
      todayDay: "2026-11-28",
      latestFactDay: "2026-11-25",
    });

    expect(window).toEqual({
      startDay: "2026-11-24",
      endDayExclusive: "2026-11-28",
      isBackfill: true,
    });
  });

  it("catches up over a long outage the same way", () => {
    const window = computeCollectionWindow({
      todayDay: "2026-12-20",
      latestFactDay: "2026-12-01",
    });

    expect(window).toEqual({
      startDay: "2026-11-30",
      endDayExclusive: "2026-12-20",
      isBackfill: true,
    });
  });

  it("reads three days on a routine run and sixty-two on the first", () => {
    expect(COST_REFRESH_DAYS).toBe(3);
    expect(COST_BACKFILL_DAYS).toBe(62);
  });
});

describe("computeRunStatus", () => {
  const success = (id: string): CostCollectionSourceResultType => ({
    id,
    status: "success",
    durationMs: 1,
  });
  const error = (id: string): CostCollectionSourceResultType => ({
    id,
    status: "error",
    durationMs: 1,
    error: "boom",
  });
  const notConfigured = (id: string): CostCollectionSourceResultType => ({
    id,
    status: "not_configured",
    durationMs: 0,
  });

  it("is a success when nothing failed", () => {
    expect(
      computeRunStatus([success("cost_explorer"), notConfigured("firecrawl")])
    ).toBe("success");
  });

  it("is partial when some source failed and others did not", () => {
    expect(
      computeRunStatus([
        success("cost_explorer"),
        error("alarms"),
        notConfigured("e2b"),
      ])
    ).toBe("partial");
  });

  it("is failed when every source that was tried failed", () => {
    expect(
      computeRunStatus([
        error("cost_explorer"),
        error("alarms"),
        notConfigured("e2b"),
      ])
    ).toBe("failed");
  });

  it("does not count a platform without a key as a failure", () => {
    expect(computeRunStatus([notConfigured("firecrawl")])).toBe("success");
  });
});
