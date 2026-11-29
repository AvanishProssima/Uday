/**
 * Display helpers for the Cost & Architecture dashboard (spec #505). Every
 * amount arrives as integer micro-USD; these are the only places it becomes
 * text, so "is this cents or dollars" cannot come up in the components.
 */

const MISSING_VALUE = "—";

function formatUsdMagnitude(dollars: number): string {
  const magnitude = Math.abs(dollars);
  // Cents matter on small amounts and are noise on large ones.
  const fractionDigits = magnitude < 1 ? 4 : magnitude < 1000 ? 2 : 0;
  return `$${magnitude.toLocaleString("en-US", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}`;
}

/** `$1,234` / `$12.34`; `—` for null, so "unknown" never reads as zero. */
export function formatUsd(microUsd: number | null | undefined): string {
  if (microUsd === null || microUsd === undefined) {
    return MISSING_VALUE;
  }
  const dollars = microUsd / 1_000_000;
  return dollars < 0
    ? `-${formatUsdMagnitude(dollars)}`
    : formatUsdMagnitude(dollars);
}

/** The same amount with an explicit sign, for credits and changes. */
export function formatUsdSigned(microUsd: number): string {
  if (microUsd > 0) {
    return `+${formatUsd(microUsd)}`;
  }
  return formatUsd(microUsd);
}

/** A short form for dense labels: `$1.2K`, `$980`. */
export function formatUsdCompact(microUsd: number | null | undefined): string {
  if (microUsd === null || microUsd === undefined) {
    return MISSING_VALUE;
  }
  const dollars = microUsd / 1_000_000;
  const magnitude = Math.abs(dollars);
  if (magnitude >= 1_000) {
    return `${dollars < 0 ? "-" : ""}$${(magnitude / 1000).toLocaleString(
      "en-US",
      {
        maximumFractionDigits: 2,
      }
    )}K`;
  }
  if (magnitude >= 10) {
    return `${dollars < 0 ? "-" : ""}$${magnitude.toFixed(0)}`;
  }
  return formatUsd(microUsd);
}

/** `1,240` / `12.5K` for quota counters. */
export function formatCount(count: number | null | undefined): string {
  if (count === null || count === undefined) {
    return MISSING_VALUE;
  }
  return count.toLocaleString("en-US", {
    notation: Math.abs(count) >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  });
}

/** `95.6%`; `—` when there is nothing to take a ratio of. */
export function formatRatio(ratio: number | null): string {
  if (ratio === null) {
    return MISSING_VALUE;
  }
  return `${(ratio * 100).toFixed(1)}%`;
}

/** `Nov 27` for a `YYYY-MM-DD` day. */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** `Nov 27, 14:05` for an ISO timestamp. */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** `3 hours ago`, `yesterday`, `4 days ago`. */
export function formatTimeAgo(iso: string, nowMs: number = Date.now()): string {
  const elapsedMs = nowMs - new Date(iso).getTime();
  if (elapsedMs < 60_000) {
    return "just now";
  }
  if (elapsedMs < 3_600_000) {
    return `${Math.floor(elapsedMs / 60_000)} minutes ago`;
  }
  if (elapsedMs < 86_400_000) {
    return `${Math.floor(elapsedMs / 3_600_000)} hours ago`;
  }
  const days = Math.floor(elapsedMs / 86_400_000);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** `340ms` / `1.2s`. */
export function formatDurationMs(durationMs: number): string {
  return durationMs < 1000
    ? `${durationMs}ms`
    : `${(durationMs / 1000).toFixed(1)}s`;
}
