import { describe, expect, it } from "vitest";

import { isValidIANATimezone } from "./timezone";

// Regression test (2026-12-01 incident): every schedule creation failed with
// "timezone returned by the model don't follow the IANA standard" for a user
// whose timezone is Asia/Kolkata, although the model correctly echoed
// "Asia/Kolkata" on every attempt (pinned via prod LLM traces). The validator
// used Intl.supportedValuesOf("timeZone") list membership, which contains only
// ONE canonical spelling per zone and excludes link zones — so valid IANA IDs
// were rejected. Which spelling is canonical depends on the Node version's
// bundled tzdata (pre-2025b: "Asia/Calcutta", "Europe/Kiev", "Asia/Saigon";
// 2025b+: "Asia/Kolkata", "Europe/Kyiv", "Asia/Ho_Chi_Minh"), so the test
// asserts BOTH spellings: on any Node version, list-membership validation
// fails at least one of each pair.
describe("isValidIANATimezone", () => {
  it.each([
    "Asia/Kolkata",
    "Asia/Calcutta",
    "Europe/Kyiv",
    "Europe/Kiev",
    "Asia/Ho_Chi_Minh",
    "Asia/Saigon",
    "Europe/Paris",
    "America/New_York",
    "UTC",
    "Etc/GMT+5",
  ])("accepts valid IANA timezone %s", (timezone) => {
    expect(isValidIANATimezone(timezone)).toBe(true);
  });

  it.each([
    "",
    "Garbage/Zone",
    "Asia/Kolkata ",
    "9/9",
    "UTC+5:30",
  ])("rejects invalid timezone %s", (timezone) => {
    expect(isValidIANATimezone(timezone)).toBe(false);
  });
});
