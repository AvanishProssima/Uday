import { describe, expect, it } from "vitest";

import {
  describeSendOutcome,
  okText,
  whatsappTargetingGuidance,
} from "./tool_text";

/**
 * The agent-facing text of the WhatsApp tools: the agent relays these
 * strings to the user and decides whether to retry on them, so each one has
 * to say exactly what happened.
 */

describe("describeSendOutcome (an immediate send — nothing retries it)", () => {
  it("says a failed send was NOT sent and invites a retry", () => {
    const text = describeSendOutcome(
      { outcome: "failed", error: "graph rate_limited (code 131056)" },
      "Document request"
    );
    expect(text).toContain("Document request");
    expect(text).toContain("NOT sent");
    expect(text).toContain("graph rate_limited (code 131056)");
    expect(text.toLowerCase()).toContain("try again");
    // Nothing retries an immediate send: promising a sweep retry would make
    // the agent wait for a message that never goes out.
    expect(text).not.toMatch(/retried by the sweep/i);
  });

  it("reports an accepted send as accepted, not delivered", () => {
    const text = describeSendOutcome({ outcome: "sent" }, "Document request");
    expect(text).toContain("sent on WhatsApp");
    expect(text).toContain("accepted by Meta");
  });

  it("reports a skipped send with its targeting reason", () => {
    const text = describeSendOutcome(
      { outcome: "skipped", reason: "stop_listed" },
      "Document request"
    );
    expect(text).toContain("NOT sent");
    expect(text).toMatch(/STOP/);
  });
});

describe("whatsappTargetingGuidance (the refusals must be true)", () => {
  it("does not call the cap an admin action — it is a platform setting", () => {
    const guidance = whatsappTargetingGuidance("cap_exhausted");
    expect(guidance).toContain("monthly WhatsApp send cap");
    expect(guidance).toMatch(/Meta/);
    expect(guidance).not.toMatch(/admin/i);
  });

  it("names a revoked membership", () => {
    expect(whatsappTargetingGuidance("no_membership")).toMatch(
      /no longer a member/
    );
  });

  it("names STOP as the global opt-out", () => {
    expect(whatsappTargetingGuidance("stop_listed")).toMatch(/STOP/);
  });

  it("falls back to the raw reason for anything else", () => {
    expect(whatsappTargetingGuidance("something_new")).toBe(
      "The message was not sent (something_new)."
    );
  });
});

describe("okText", () => {
  it("wraps a string as a text tool result", () => {
    const result = okText("hello");
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toEqual([{ type: "text", text: "hello" }]);
    }
  });
});
