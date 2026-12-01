// IANA timezone validation for user/model-provided timezone strings.
//
// Must accept link zones ("Asia/Kolkata"), not just the one canonical
// spelling per zone ("Asia/Calcutta" on Node 24.16.0's bundled tzdata —
// the canonical flips again on tzdata >= 2025b). Found live as every
// schedule creation failing validation for an Asia/Kolkata user while the
// model's answers were correct (2026-12-01, conversation OjyEVOwN1f).
export function isValidIANATimezone(timezone: string): boolean {
  // Intl.DateTimeFormat accepts every valid IANA ID — canonical zones, link
  // zones and special IDs (UTC, Etc/*) alike — and throws a RangeError on
  // anything else. List membership via Intl.supportedValuesOf("timeZone")
  // would only accept the single canonical spelling per zone bundled with the
  // running Node version.
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}
