import { describe, expect, it } from "vitest";

import {
  decideWhatsAppReopener,
  isWhatsAppWindowOpen,
  shouldStartNewWhatsAppConversation,
  WHATSAPP_CONVERSATION_IDLE_MS,
  WHATSAPP_FREE_FORM_WINDOW_MS,
  WHATSAPP_REOPENER_MAX_ATTEMPTS,
  WHATSAPP_REOPENER_MIN_INTERVAL_MS,
  WHATSAPP_TYPING_INDICATOR_REISSUE_MS,
} from "./chat_window";

// The 24h free-form window and the Re-opener caps as PURE predicates
// (ticket #462; decision #429). No wall clock: every instant is a fixed
// literal, and every expected value comes from the decision text — "free-form
// replies within 24 hours of the teammate's last inbound", "max 1 per 24h,
// stops after N attempts" (N = 2) — never from the module under test.

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const SECOND_MS = 1_000;

// Mon, 23 Nov 2026, 10:00:00 UTC — the teammate's last inbound.
const LAST_INBOUND_AT_MS = Date.UTC(2026, 10, 23, 10, 0, 0);

describe("isWhatsAppWindowOpen (the 24h free-form window)", () => {
  it("is open the moment the inbound lands", () => {
    expect(
      isWhatsAppWindowOpen({
        lastInboundAtMs: LAST_INBOUND_AT_MS,
        nowMs: LAST_INBOUND_AT_MS,
      })
    ).toBe(true);
  });

  it("is open one second before the 24h mark", () => {
    expect(
      isWhatsAppWindowOpen({
        lastInboundAtMs: LAST_INBOUND_AT_MS,
        nowMs: LAST_INBOUND_AT_MS + 24 * HOUR_MS - SECOND_MS,
      })
    ).toBe(true);
  });

  it("is closed exactly at the 24h mark", () => {
    expect(
      isWhatsAppWindowOpen({
        lastInboundAtMs: LAST_INBOUND_AT_MS,
        nowMs: LAST_INBOUND_AT_MS + 24 * HOUR_MS,
      })
    ).toBe(false);
  });

  it("is closed long after", () => {
    expect(
      isWhatsAppWindowOpen({
        lastInboundAtMs: LAST_INBOUND_AT_MS,
        nowMs: LAST_INBOUND_AT_MS + 3 * 24 * HOUR_MS,
      })
    ).toBe(false);
  });

  it("is open when the inbound timestamp is slightly AHEAD of now (clock skew)", () => {
    expect(
      isWhatsAppWindowOpen({
        lastInboundAtMs: LAST_INBOUND_AT_MS,
        nowMs: LAST_INBOUND_AT_MS - 5 * MINUTE_MS,
      })
    ).toBe(true);
  });

  it("is closed when the last inbound is unknown", () => {
    expect(
      isWhatsAppWindowOpen({ lastInboundAtMs: null, nowMs: LAST_INBOUND_AT_MS })
    ).toBe(false);
  });

  it("uses a 24-hour window", () => {
    expect(WHATSAPP_FREE_FORM_WINDOW_MS).toBe(24 * HOUR_MS);
  });
});

describe("decideWhatsAppReopener (the Re-opener caps)", () => {
  const REOPENED_AT_MS = LAST_INBOUND_AT_MS + 25 * HOUR_MS;

  it("allows the first re-opener", () => {
    expect(
      decideWhatsAppReopener({
        reopenerCount: 0,
        lastReopenerAtMs: null,
        nowMs: REOPENED_AT_MS,
      })
    ).toEqual({ send: true });
  });

  it("refuses a second re-opener inside 24h of the last one (at most 1 per 24h)", () => {
    expect(
      decideWhatsAppReopener({
        reopenerCount: 1,
        lastReopenerAtMs: REOPENED_AT_MS,
        nowMs: REOPENED_AT_MS + 24 * HOUR_MS - SECOND_MS,
      })
    ).toEqual({ send: false, reason: "too_soon" });
  });

  it("allows the second re-opener exactly 24h after the first", () => {
    expect(
      decideWhatsAppReopener({
        reopenerCount: 1,
        lastReopenerAtMs: REOPENED_AT_MS,
        nowMs: REOPENED_AT_MS + 24 * HOUR_MS,
      })
    ).toEqual({ send: true });
  });

  it("STOPS after N = 2 attempts, however much time passes", () => {
    expect(
      decideWhatsAppReopener({
        reopenerCount: 2,
        lastReopenerAtMs: REOPENED_AT_MS,
        nowMs: REOPENED_AT_MS + 30 * 24 * HOUR_MS,
      })
    ).toEqual({ send: false, reason: "max_attempts" });
  });

  it("still stops after N when the attempts were far apart", () => {
    expect(
      decideWhatsAppReopener({
        reopenerCount: 5,
        lastReopenerAtMs: null,
        nowMs: REOPENED_AT_MS,
      })
    ).toEqual({ send: false, reason: "max_attempts" });
  });

  it("reports max_attempts ahead of too_soon when both apply", () => {
    // The stronger reason wins: nothing an interval wait would fix.
    expect(
      decideWhatsAppReopener({
        reopenerCount: 2,
        lastReopenerAtMs: REOPENED_AT_MS,
        nowMs: REOPENED_AT_MS + MINUTE_MS,
      })
    ).toEqual({ send: false, reason: "max_attempts" });
  });

  it("treats a count with no recorded send time as not-recently-sent", () => {
    expect(
      decideWhatsAppReopener({
        reopenerCount: 1,
        lastReopenerAtMs: null,
        nowMs: REOPENED_AT_MS,
      })
    ).toEqual({ send: true });
  });

  it("carries the decision's numbers: 2 attempts, 24h apart", () => {
    expect(WHATSAPP_REOPENER_MAX_ATTEMPTS).toBe(2);
    expect(WHATSAPP_REOPENER_MIN_INTERVAL_MS).toBe(24 * HOUR_MS);
  });
});

describe("shouldStartNewWhatsAppConversation (when a NEW conversation starts)", () => {
  const NOW_MS = Date.UTC(2026, 10, 23, 10, 0, 0);
  const base = {
    inboundAtMs: NOW_MS,
    resolvedAgentConfigurationId: "agent_a",
  };

  it("starts one for a sender's first message (no thread yet)", () => {
    expect(shouldStartNewWhatsAppConversation({ ...base, thread: null })).toBe(
      true
    );
  });

  it("continues the cached conversation for a recent thread on the same agent", () => {
    expect(
      shouldStartNewWhatsAppConversation({
        ...base,
        thread: {
          conversationExists: true,
          agentConfigurationId: "agent_a",
          lastInboundAtMs: NOW_MS - 2 * HOUR_MS,
        },
      })
    ).toBe(false);
  });

  it("continues a thread that is exactly at the idle horizon", () => {
    expect(
      shouldStartNewWhatsAppConversation({
        ...base,
        thread: {
          conversationExists: true,
          agentConfigurationId: "agent_a",
          lastInboundAtMs: NOW_MS - WHATSAPP_CONVERSATION_IDLE_MS,
        },
      })
    ).toBe(false);
  });

  it("starts a new one once the thread has been idle LONGER than the horizon", () => {
    expect(
      shouldStartNewWhatsAppConversation({
        ...base,
        thread: {
          conversationExists: true,
          agentConfigurationId: "agent_a",
          lastInboundAtMs: NOW_MS - WHATSAPP_CONVERSATION_IDLE_MS - SECOND_MS,
        },
      })
    ).toBe(true);
  });

  it("starts a new one when the WhatsApp Agent changed", () => {
    expect(
      shouldStartNewWhatsAppConversation({
        ...base,
        thread: {
          conversationExists: true,
          agentConfigurationId: "agent_previous",
          lastInboundAtMs: NOW_MS - MINUTE_MS,
        },
      })
    ).toBe(true);
  });

  it("starts a new one when the cached conversation was deleted", () => {
    expect(
      shouldStartNewWhatsAppConversation({
        ...base,
        thread: {
          conversationExists: false,
          agentConfigurationId: "agent_a",
          lastInboundAtMs: NOW_MS - MINUTE_MS,
        },
      })
    ).toBe(true);
  });

  it("continues the thread across the 24h window (the re-opener round trip)", () => {
    // A reply to a re-opener re-opens the window; the conversation context
    // must survive the silence — this is the document-chasing case.
    expect(
      shouldStartNewWhatsAppConversation({
        ...base,
        thread: {
          conversationExists: true,
          agentConfigurationId: "agent_a",
          lastInboundAtMs: NOW_MS - 30 * HOUR_MS,
        },
      })
    ).toBe(false);
  });

  it("re-issues the typing indicator about every 25 seconds", () => {
    expect(WHATSAPP_TYPING_INDICATOR_REISSUE_MS).toBe(25 * SECOND_MS);
  });
});
