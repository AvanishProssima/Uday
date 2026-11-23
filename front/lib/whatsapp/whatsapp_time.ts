/**
 * WhatsApp notification time rules (ticket #461, scope (d)) — pure, DB-free.
 *
 * Everything is expressed in Asia/Kolkata (the workspace timezone, decision
 * #430): quiet hours are 21:00–08:00 IST (hold-and-release), the monthly
 * send-cap window is the IST calendar month, and template parameters render
 * due dates as IST wall-clock strings.
 *
 * `Intl` with an explicit `timeZone` is the single source of zone math —
 * no hand-rolled offset arithmetic (IST is +05:30 with no DST today, but
 * the functions must not silently break if that ever changes).
 */

import type { WhatsAppCatalogLanguage } from "./templates";

export const WHATSAPP_WORKSPACE_TIMEZONE = "Asia/Kolkata";

/** Quiet hours: 21:00 IST (inclusive) through 08:00 IST (exclusive). */
export const WHATSAPP_QUIET_HOURS_START_HOUR = 21;
export const WHATSAPP_QUIET_HOURS_END_HOUR = 8;

function zonedParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: WHATSAPP_WORKSPACE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts: Record<string, number> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") {
      parts[part.type] = Number.parseInt(part.value, 10);
    }
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
  };
}

/** The hour of day (0-23) in the workspace timezone. */
export function zonedHourOfDay(date: Date): number {
  return zonedParts(date).hour;
}

/** True when the instant falls inside 21:00-08:00 IST (inclusive start). */
export function isWithinWhatsAppQuietHours(date: Date): boolean {
  const hour = zonedHourOfDay(date);
  return (
    hour >= WHATSAPP_QUIET_HOURS_START_HOUR ||
    hour < WHATSAPP_QUIET_HOURS_END_HOUR
  );
}

/**
 * The next instant (>= `date`) at which quiet hours end — 08:00 IST. During
 * daytime this is the input instant itself (no wait).
 */
export function nextWhatsAppQuietHoursEnd(date: Date): Date {
  const parts = zonedParts(date);
  if (!isWithinWhatsAppQuietHours(date)) {
    return date;
  }
  if (parts.hour >= WHATSAPP_QUIET_HOURS_START_HOUR) {
    // Evening quiet: release is 08:00 the NEXT calendar IST day.
    const nextDay = new Date(date.getTime());
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    return istWallClockToUtc(
      zonedParts(nextDay).year,
      zonedParts(nextDay).month,
      zonedParts(nextDay).day,
      WHATSAPP_QUIET_HOURS_END_HOUR
    );
  }
  // Past-midnight quiet: release is 08:00 the SAME calendar IST day.
  return istWallClockToUtc(
    parts.year,
    parts.month,
    parts.day,
    WHATSAPP_QUIET_HOURS_END_HOUR
  );
}

/**
 * Hold-and-release (decision #428): a send landing inside quiet hours is
 * released at the next 08:00 IST; anything else is unchanged.
 */
export function shiftForWhatsAppQuietHours(date: Date): Date {
  if (!isWithinWhatsAppQuietHours(date)) {
    return date;
  }
  return nextWhatsAppQuietHoursEnd(date);
}

/**
 * The UTC instant of an IST wall-clock time. IST is fixed UTC+5:30; derive
 * the offset from the zone itself via Intl (no hand-coded constant) by
 * formatting a known UTC instant and measuring the skew.
 */
function istWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0
): Date {
  // Guess UTC first, then correct by the actual IST offset at that guess.
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offsetMinutes = istOffsetMinutesAt(new Date(guess));
  return new Date(guess - offsetMinutes * 60_000);
}

/**
 * The UTC instant of the given IST wall-clock time on the SAME IST
 * calendar day as `date` — e.g. "today 08:30 IST".
 */
export function istWallClockToday(date: Date, hour: number, minute = 0): Date {
  const parts = zonedParts(date);
  return istWallClockToUtc(parts.year, parts.month, parts.day, hour, minute);
}

function istOffsetMinutesAt(date: Date): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: WHATSAPP_WORKSPACE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts: Record<string, number> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") {
      parts[part.type] = Number.parseInt(part.value, 10);
    }
  }
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  return Math.round((asUtc - date.getTime()) / 60_000);
}

/**
 * The start of the current IST calendar month — the monthly send-cap window
 * opens here (decision #430: "monthly send cap per workspace" on the
 * workspace's own timezone, not the platform's).
 */
export function istMonthStart(date: Date): Date {
  const parts = zonedParts(date);
  return istWallClockToUtc(parts.year, parts.month, 1, 0);
}

/** The IST calendar day as YYYY-MM-DD — the daily digest's dedupe day. */
export function istDateKey(date: Date): string {
  const parts = zonedParts(date);
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

const EN_DUE_DATE_FORMAT = new Intl.DateTimeFormat("en-IN", {
  timeZone: WHATSAPP_WORKSPACE_TIMEZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const HI_DUE_DATE_FORMAT = new Intl.DateTimeFormat("hi-IN", {
  timeZone: WHATSAPP_WORKSPACE_TIMEZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/**
 * Render a due instant for a template body parameter — the IST wall clock in
 * the template's language, with an explicit IST marker so a teammate reading
 * "due 5:00 PM" cannot mistake the zone. The catalog's example values ("Fri,
 * 20 Nov, 5:00 PM") were authored to match this shape.
 */
export function formatDueDateForTemplate(
  date: Date,
  language: WhatsAppCatalogLanguage
): string {
  const formatted =
    language === "hi"
      ? HI_DUE_DATE_FORMAT.format(date)
      : EN_DUE_DATE_FORMAT.format(date);
  return `${formatted.replace(/\u202f/g, " ")} IST`;
}
