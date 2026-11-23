import { describe, expect, it } from "vitest";

import {
  formatDateForTemplate,
  formatDueDateForTemplate,
  istDateKey,
  istMonthStart,
  isWithinWhatsAppQuietHours,
  nextWhatsAppQuietHoursEnd,
  parseWhatsAppToolInstant,
  shiftForWhatsAppQuietHours,
  zonedHourOfDay,
} from "./whatsapp_time";

/**
 * The quiet-hours / timezone math (ticket #461, scope (d)): every rule is
 * expressed in Asia/Kolkata regardless of the host's timezone — the tests
 * construct instants with explicit +05:30 offsets so they are deterministic
 * on any machine.
 */

// 2026-11-22 is a Sunday; IST = UTC+5:30.
const IST = "+05:30";

describe("zonedHourOfDay (Asia/Kolkata)", () => {
  it("reads the IST hour, not the host hour", () => {
    // 17:00 IST == 11:30 UTC.
    expect(zonedHourOfDay(new Date(`2026-11-22T17:00:00${IST}`))).toBe(17);
    // 00:15 IST on Nov 23 == 18:45 UTC Nov 22.
    expect(zonedHourOfDay(new Date(`2026-11-23T00:15:00${IST}`))).toBe(0);
  });
});

describe("isWithinWhatsAppQuietHours (21:00-08:00 IST)", () => {
  it.each([
    ["20:59 IST — just before quiet", `2026-11-22T20:59:00${IST}`, false],
    ["21:00 IST — quiet begins", `2026-11-22T21:00:00${IST}`, true],
    ["23:30 IST — quiet", `2026-11-22T23:30:00${IST}`, true],
    ["00:15 IST — quiet (past midnight)", `2026-11-23T00:15:00${IST}`, true],
    ["07:59 IST — still quiet", `2026-11-23T07:59:00${IST}`, true],
    ["08:00 IST — quiet ended", `2026-11-23T08:00:00${IST}`, false],
    ["13:00 IST — daytime", `2026-11-22T13:00:00${IST}`, false],
  ])("%s", (_label, iso, expected) => {
    expect(isWithinWhatsAppQuietHours(new Date(iso))).toBe(expected);
  });
});

describe("shiftForWhatsAppQuietHours (hold-and-release)", () => {
  it("shifts a send inside quiet hours to the next 08:00 IST", () => {
    // 22:00 IST Nov 22 -> 08:00 IST Nov 23 == 02:30 UTC.
    const shifted = shiftForWhatsAppQuietHours(
      new Date(`2026-11-22T22:00:00${IST}`)
    );
    expect(shifted.toISOString()).toBe("2026-11-23T02:30:00.000Z");
  });

  it("shifts a just-after-midnight send to the same morning 08:00 IST", () => {
    const shifted = shiftForWhatsAppQuietHours(
      new Date(`2026-11-23T00:15:00${IST}`)
    );
    expect(shifted.toISOString()).toBe("2026-11-23T02:30:00.000Z");
  });

  it("leaves daytime sends unchanged", () => {
    const at = new Date(`2026-11-22T17:00:00${IST}`);
    expect(shiftForWhatsAppQuietHours(at).getTime()).toBe(at.getTime());
  });

  it("leaves the 08:00 boundary itself unchanged (release is immediate at 08:00)", () => {
    const at = new Date(`2026-11-23T08:00:00${IST}`);
    expect(shiftForWhatsAppQuietHours(at).getTime()).toBe(at.getTime());
  });
});

describe("nextWhatsAppQuietHoursEnd", () => {
  it("returns the next 08:00 IST instant from inside quiet hours", () => {
    const end = nextWhatsAppQuietHoursEnd(
      new Date(`2026-11-22T23:00:00${IST}`)
    );
    expect(end.toISOString()).toBe("2026-11-23T02:30:00.000Z");
  });

  it("returns the input instant when it is already the release moment", () => {
    const at = new Date(`2026-11-23T08:00:00${IST}`);
    expect(nextWhatsAppQuietHoursEnd(at).getTime()).toBe(at.getTime());
  });

  it("returns the input instant during daytime (no wait)", () => {
    const at = new Date(`2026-11-22T14:00:00${IST}`);
    expect(nextWhatsAppQuietHoursEnd(at).getTime()).toBe(at.getTime());
  });
});

describe("istMonthStart (the monthly cap window)", () => {
  it("returns midnight IST on the 1st of the current IST month", () => {
    // 2026-11-22 17:00 IST -> month start Nov 1 00:00 IST == Oct 31 18:30 UTC.
    const start = istMonthStart(new Date(`2026-11-22T17:00:00${IST}`));
    expect(start.toISOString()).toBe("2026-10-31T18:30:00.000Z");
  });

  it("assigns the last IST hours of a UTC month to the NEXT IST month", () => {
    // 2026-11-01 02:00 IST (Nov 1 in IST) belongs to November, even though
    // the UTC instant is Oct 31 20:30Z.
    const start = istMonthStart(new Date("2026-10-31T20:30:00.000Z"));
    expect(start.toISOString()).toBe("2026-10-31T18:30:00.000Z");
  });

  it("is stable across the month", () => {
    const a = istMonthStart(new Date(`2026-11-05T09:00:00${IST}`));
    const b = istMonthStart(new Date(`2026-11-28T23:00:00${IST}`));
    expect(a.getTime()).toBe(b.getTime());
  });
});

describe("istDateKey (the digest dedupe day)", () => {
  it("keys by the IST calendar day, not the UTC day", () => {
    // 18:30 UTC Nov 22 == 00:00 IST Nov 23.
    expect(istDateKey(new Date("2026-11-22T18:30:00.000Z"))).toBe("2026-11-23");
    expect(istDateKey(new Date("2026-11-22T17:00:00.000Z"))).toBe("2026-11-22");
  });
});

describe("formatDueDateForTemplate (template parameter rendering)", () => {
  it("renders en in IST with an explicit IST marker", () => {
    // 17:00 IST.
    const formatted = formatDueDateForTemplate(
      new Date("2026-11-20T11:30:00.000Z"),
      "en"
    );
    expect(formatted).toMatch(/Fri/i);
    expect(formatted).toContain("20");
    expect(formatted).toContain("Nov");
    expect(formatted).toMatch(/5:00/i);
    expect(formatted).toContain("IST");
  });

  it("renders hi with Hindi month names in IST", () => {
    const formatted = formatDueDateForTemplate(
      new Date("2026-11-20T11:30:00.000Z"),
      "hi"
    );
    // hi-IN's short month for November (नव॰ — the Intl abbreviation of नवंबर).
    expect(formatted).toContain("नव॰");
  });

  it("renders the same instant identically on any host timezone", () => {
    const en = formatDueDateForTemplate(
      new Date("2026-11-20T11:30:00.000Z"),
      "en"
    );
    // The formatted value must not drift between hosts: only the IST wall
    // clock (17:00) may appear, never a UTC one (11:30).
    expect(en).not.toContain("11:30");
  });
});

// The agent tool's time input (ticket #461): everything this module does is
// expressed in Asia/Kolkata, so a value that carries no zone is read as
// Asia/Kolkata too — never as UTC (decision #430: the workspace timezone).
describe("parseWhatsAppToolInstant (zone-less input is Asia/Kolkata)", () => {
  it("reads a date-only value as that calendar day in IST", () => {
    const parsed = parseWhatsAppToolInstant("2026-11-24");
    expect(parsed?.dateOnly).toBe(true);
    // 24 Nov 2026 00:00 IST == 18:30 UTC on the 23rd.
    expect(parsed?.date.toISOString()).toBe("2026-11-23T18:30:00.000Z");
  });

  it("reads a bare datetime as Asia/Kolkata wall-clock time", () => {
    // 17:00 IST == 11:30 UTC — not 17:00 UTC.
    expect(
      parseWhatsAppToolInstant("2026-11-24T17:00:00")?.date.toISOString()
    ).toBe("2026-11-24T11:30:00.000Z");
    expect(parseWhatsAppToolInstant("2026-11-24T17:00")?.dateOnly).toBe(false);
  });

  it("honours an explicit offset or Z", () => {
    expect(
      parseWhatsAppToolInstant("2026-11-24T17:00:00Z")?.date.toISOString()
    ).toBe("2026-11-24T17:00:00.000Z");
    expect(
      parseWhatsAppToolInstant("2026-11-24T17:00:00+05:30")?.date.toISOString()
    ).toBe("2026-11-24T11:30:00.000Z");
    expect(
      parseWhatsAppToolInstant("2026-11-24T09:00:00-05:00")?.date.toISOString()
    ).toBe("2026-11-24T14:00:00.000Z");
  });

  it("refuses anything that is not an ISO date or datetime", () => {
    expect(parseWhatsAppToolInstant("not a date")).toBeNull();
    expect(parseWhatsAppToolInstant("")).toBeNull();
    expect(parseWhatsAppToolInstant("2026-13-45")).toBeNull();
    // 30 February is not a calendar day (it must not roll over to March).
    expect(parseWhatsAppToolInstant("2026-02-30")).toBeNull();
    expect(parseWhatsAppToolInstant("2026-02-30T17:00:00")).toBeNull();
    expect(parseWhatsAppToolInstant("Nov 24, 2026 5:00 PM")).toBeNull();
  });
});

describe("formatDateForTemplate (a date-only deadline renders as a date)", () => {
  it("renders the IST calendar day without a clock time", () => {
    // 15 Jan 2030 23:59 IST.
    const formatted = formatDateForTemplate(
      new Date("2030-01-15T18:29:00.000Z"),
      "en"
    );
    expect(formatted).toBe("Tue, 15 Jan");
  });

  it("keeps the day on the IST calendar for a late-UTC instant", () => {
    // 15 Jan 2030 20:00 UTC is still 16 Jan in IST (01:30).
    const formatted = formatDateForTemplate(
      new Date("2030-01-15T20:00:00.000Z"),
      "en"
    );
    expect(formatted).toBe("Wed, 16 Jan");
  });

  it("renders the Hindi month in IST", () => {
    const formatted = formatDateForTemplate(
      new Date("2030-01-15T18:29:00.000Z"),
      "hi"
    );
    expect(formatted).toContain("15");
    expect(formatted).not.toMatch(/am|pm/i);
  });
});
