/**
 * UTC day arithmetic for the Cost & Architecture dashboard (spec #505).
 *
 * Cost Explorer days are UTC calendar days and every stored `day` is a
 * `YYYY-MM-DD` string, so all arithmetic here is millisecond-based on UTC
 * midnight: no time zones, no daylight-saving edges.
 */

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` for a Date, in UTC. */
export function formatUtcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Parse a `YYYY-MM-DD` day into a Date at UTC midnight. */
export function parseUtcDay(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The day `days` after (or, if negative, before) `day`. */
export function addDays(day: string, days: number): string {
  return formatUtcDay(new Date(parseUtcDay(day).getTime() + days * DAY_MS));
}

/** `endDay - startDay`, in whole days (negative when endDay is earlier). */
export function diffDays(startDay: string, endDay: string): number {
  return Math.round(
    (parseUtcDay(endDay).getTime() - parseUtcDay(startDay).getTime()) / DAY_MS
  );
}

/** The first day of the calendar month `day` falls in. */
export function monthStartDay(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** Every day from `startDay` to `endDay`, both inclusive. */
export function listDays(startDay: string, endDay: string): string[] {
  const days: string[] = [];
  for (let offset = 0; offset <= diffDays(startDay, endDay); offset++) {
    days.push(addDays(startDay, offset));
  }
  return days;
}
