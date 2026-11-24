import { describe, expect, it } from "vitest";

import {
  chunkWhatsAppText,
  isStopWhatsAppTranscript,
  toWhatsAppText,
  WHATSAPP_AGENT_CHAT_REPLIES,
  WHATSAPP_AGENT_QUICK_REPLIES,
  WHATSAPP_REPLY_MAX_CHUNKS,
  WHATSAPP_TEXT_MAX_LENGTH,
  whatsappUnsupportedMediaNotice,
  whatsappUnsupportedTypeNotice,
} from "./chat_text";
import {
  WHATSAPP_INTERACTIVE_BUTTON_TITLE_MAX_LENGTH,
  WHATSAPP_INTERACTIVE_MAX_BUTTONS,
} from "./client";

// Pure text logic of the chat reply layer (ticket #462). Limits are Meta's:
// a text message carries at most 4,096 characters. Expected values are
// independent literals.

describe("chunkWhatsAppText (the 4,096-character text limit)", () => {
  it("returns a short answer as one untruncated chunk", () => {
    expect(chunkWhatsAppText("Short answer.")).toEqual({
      chunks: ["Short answer."],
      truncated: false,
    });
  });

  it("keeps an answer of exactly the limit whole", () => {
    const text = "x".repeat(WHATSAPP_TEXT_MAX_LENGTH);
    const result = chunkWhatsAppText(text);
    expect(result.chunks).toEqual([text]);
    expect(result.truncated).toBe(false);
  });

  it("splits at paragraph breaks and loses nothing", () => {
    const first = "a".repeat(3_000);
    const second = "b".repeat(3_000);
    const text = `${first}\n\n${second}`;

    const result = chunkWhatsAppText(text);

    expect(result.truncated).toBe(false);
    expect(result.chunks).toHaveLength(2);
    expect(result.chunks.join("")).toBe(text);
    for (const chunk of result.chunks) {
      expect(chunk.length).toBeLessThanOrEqual(WHATSAPP_TEXT_MAX_LENGTH);
    }
  });

  it("keeps paragraphs that fit together in one chunk", () => {
    const text = `${"a".repeat(2_000)}\n\n${"b".repeat(2_000)}`;
    expect(chunkWhatsAppText(text).chunks).toEqual([text]);
  });

  it("hard-cuts a single unbroken line and loses nothing", () => {
    const text = "x".repeat(10_000);

    const result = chunkWhatsAppText(text);

    expect(result.truncated).toBe(false);
    expect(result.chunks.map((chunk) => chunk.length)).toEqual([
      4_096, 4_096, 1_808,
    ]);
    expect(result.chunks.join("")).toBe(text);
  });

  it("splits an over-long paragraph at line breaks before hard-cutting", () => {
    const lines = ["l".repeat(2_000), "m".repeat(2_000), "n".repeat(2_000)];
    const text = lines.join("\n");

    const result = chunkWhatsAppText(text);

    expect(result.chunks).toHaveLength(2);
    expect(result.chunks.join("")).toBe(text);
    // The first chunk ends on a line boundary, not mid-line.
    expect(result.chunks[0]?.endsWith("\n")).toBe(true);
  });

  it("caps the number of chunks and says so in the last one", () => {
    const paragraphs = Array.from({ length: 6 }, (_, i) =>
      String(i).repeat(4_000)
    );
    const text = paragraphs.join("\n\n");

    const result = chunkWhatsAppText(text);

    expect(result.truncated).toBe(true);
    expect(result.chunks).toHaveLength(WHATSAPP_REPLY_MAX_CHUNKS);
    for (const chunk of result.chunks) {
      expect(chunk.length).toBeLessThanOrEqual(WHATSAPP_TEXT_MAX_LENGTH);
    }
    // The leading chunks are delivered verbatim...
    const firstThree = paragraphs.slice(0, 3).join("\n\n");
    expect(result.chunks.slice(0, 3).join("")).toBe(firstThree + "\n\n");
    // ...and the last one is cut to fit, not silently dropped.
    expect(result.chunks[3]).toContain("truncated");
    expect(result.chunks[3]).toContain("continue in Uday");
  });

  it("answers an empty text with no chunks", () => {
    expect(chunkWhatsAppText("")).toEqual({ chunks: [], truncated: false });
  });
});

describe("toWhatsAppText (agent markdown to WhatsApp formatting)", () => {
  it("maps headings, bold, italic, lists, links, code and fenced blocks", () => {
    const markdown = [
      "# Summary",
      "",
      "You asked about **tender IREPS/041**. The *deadline* is Friday. See [the portal](https://ireps.example.com/t/041) for `reference_id`.",
      "",
      "- Collect the GST certificate",
      "* Inform Ravi",
      "",
      "```json",
      '{"status": "open"}',
      "```",
    ].join("\n");

    expect(toWhatsAppText(markdown)).toBe(
      [
        "*Summary*",
        "",
        "You asked about *tender IREPS/041*. The _deadline_ is Friday. See the portal (https://ireps.example.com/t/041) for ```reference_id```.",
        "",
        "• Collect the GST certificate",
        "• Inform Ravi",
        "",
        "```",
        '{"status": "open"}',
        "```",
      ].join("\n")
    );
  });

  it("does not turn a bold span into italics", () => {
    expect(toWhatsAppText("**bold** and *italic*")).toBe("*bold* and _italic_");
  });

  it("leaves underscores inside identifiers alone", () => {
    expect(toWhatsAppText("Set file_name and user_id first.")).toBe(
      "Set file_name and user_id first."
    );
  });

  it("strikes through with WhatsApp's single tilde", () => {
    expect(toWhatsAppText("~~old~~ new")).toBe("~old~ new");
  });

  it("passes plain text through untouched", () => {
    expect(toWhatsAppText("The GST certificate is due by 5 PM.")).toBe(
      "The GST certificate is due by 5 PM."
    );
  });
});

describe("isStopWhatsAppTranscript (STOP by voice note — probe finding F5)", () => {
  it("matches a transcribed standalone STOP with spoken punctuation", () => {
    expect(isStopWhatsAppTranscript("Stop.")).toBe(true);
    expect(isStopWhatsAppTranscript("STOP!")).toBe(true);
    expect(isStopWhatsAppTranscript("  stop, ")).toBe(true);
    expect(isStopWhatsAppTranscript('"Stop?"')).toBe(true);
  });

  it("does NOT revoke consent for a sentence that merely contains stop", () => {
    expect(isStopWhatsAppTranscript("Stop the build")).toBe(false);
    expect(isStopWhatsAppTranscript("please stop")).toBe(false);
    expect(isStopWhatsAppTranscript("Don't stop the reminders")).toBe(false);
    expect(isStopWhatsAppTranscript("bus stop")).toBe(false);
  });

  it("does not match empty or repeated speech", () => {
    expect(isStopWhatsAppTranscript("")).toBe(false);
    expect(isStopWhatsAppTranscript("...")).toBe(false);
    expect(isStopWhatsAppTranscript("stop stop")).toBe(false);
  });
});

describe("WHATSAPP_AGENT_CHAT_REPLIES (the honest system-authored replies)", () => {
  it("each fits in ONE WhatsApp message", () => {
    for (const reply of Object.values(WHATSAPP_AGENT_CHAT_REPLIES)) {
      expect(reply.length).toBeGreaterThan(0);
      expect(reply.length).toBeLessThanOrEqual(WHATSAPP_TEXT_MAX_LENGTH);
    }
  });

  it("the no-agent reply says nobody answered and what the teammate can do", () => {
    const reply = WHATSAPP_AGENT_CHAT_REPLIES.noAgent;
    expect(reply).toMatch(/could not answer/i);
    expect(reply).toMatch(/admin/i);
  });
});

describe("WHATSAPP_AGENT_QUICK_REPLIES (the in-session button row)", () => {
  it("stays inside Meta's in-session limits: at most 3 buttons, titles of at most 20 characters", () => {
    expect(WHATSAPP_AGENT_QUICK_REPLIES.length).toBeLessThanOrEqual(
      WHATSAPP_INTERACTIVE_MAX_BUTTONS
    );
    for (const button of WHATSAPP_AGENT_QUICK_REPLIES) {
      expect(button.title.length).toBeGreaterThan(0);
      expect(button.title.length).toBeLessThanOrEqual(
        WHATSAPP_INTERACTIVE_BUTTON_TITLE_MAX_LENGTH
      );
    }
  });

  it("gives every button its own id (the id is what a tap echoes back)", () => {
    const ids = WHATSAPP_AGENT_QUICK_REPLIES.map((button) => button.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("whatsappUnsupportedMediaNotice", () => {
  it("names the attachment type and lists what two-way chat does open", () => {
    const notice = whatsappUnsupportedMediaNotice("video/mp4");
    expect(notice).toContain('"video/mp4"');
    expect(notice).toMatch(/voice note, a photo or a document/);
    expect(notice.length).toBeLessThanOrEqual(WHATSAPP_TEXT_MAX_LENGTH);
  });
});

describe("whatsappUnsupportedTypeNotice", () => {
  it("names the type and lists what two-way chat does read", () => {
    const notice = whatsappUnsupportedTypeNotice("sticker");
    expect(notice).toContain('"sticker"');
    expect(notice).toMatch(/text, a voice note, a photo or a document/);
    expect(notice.length).toBeLessThanOrEqual(WHATSAPP_TEXT_MAX_LENGTH);
  });
});
