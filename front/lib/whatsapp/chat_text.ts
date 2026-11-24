import type { WhatsAppQuickReplyButton } from "./client";

/**
 * The chat reply layer's pure text logic (ticket #462): turning the agent's
 * final answer into WhatsApp messages, and the honest system-authored replies
 * the teammate gets when no agent answer is coming. DB-free and clock-free.
 *
 * WhatsApp text messages carry at most 4,096 characters and cannot be edited,
 * so a long answer is CHUNKED (never progressively edited). The agent's
 * content is markdown; WhatsApp understands only its own light formatting
 * (`*bold*`, `_italic_`, `~strike~`, ```mono```), so headings, lists, links
 * and code are mapped onto that — and nothing else is touched.
 */

export const WHATSAPP_TEXT_MAX_LENGTH = 4_096;

/**
 * The quick-reply row that rides an agent answer's last chunk: taps that let
 * a teammate answer from a phone without typing. Each tap returns to the
 * agent as that text (the ingestion layer surfaces a button's title as the
 * message text), so the labels are phrased as things one would say.
 */
export const WHATSAPP_AGENT_QUICK_REPLIES: readonly [
  WhatsAppQuickReplyButton,
  ...WhatsAppQuickReplyButton[],
] = [
  { id: "thanks", title: "Thanks" },
  { id: "tell_me_more", title: "Tell me more" },
  { id: "next_steps", title: "Next steps" },
];

/**
 * A reply longer than this many messages is cut, with a closing line saying
 * so: a runaway agent answer must not flood a phone. The full answer stays in
 * the Uday conversation.
 */
export const WHATSAPP_REPLY_MAX_CHUNKS = 4;

const TRUNCATION_SUFFIX = "\n\n[Reply truncated — continue in Uday]";

export interface ChunkedWhatsAppText {
  chunks: string[];
  /** True when the text was longer than the chunk cap and was cut. */
  truncated: boolean;
}

/**
 * Split a text into messages of at most `maxLength` characters, breaking at
 * paragraph boundaries first, then line boundaries, then anywhere. Nothing is
 * lost: `chunks.join("")` reproduces the text unless `truncated` is true.
 */
export function chunkWhatsAppText(
  text: string,
  {
    maxLength = WHATSAPP_TEXT_MAX_LENGTH,
    maxChunks = WHATSAPP_REPLY_MAX_CHUNKS,
  }: { maxLength?: number; maxChunks?: number } = {}
): ChunkedWhatsAppText {
  if (text.length === 0) {
    return { chunks: [], truncated: false };
  }
  const pieces = splitWithinLimit(text, maxLength);
  const chunks = packPieces(pieces, maxLength);
  if (chunks.length <= maxChunks) {
    return { chunks, truncated: false };
  }
  const kept = chunks.slice(0, maxChunks - 1);
  const remaining = chunks.slice(maxChunks - 1).join("");
  const room = Math.max(0, maxLength - TRUNCATION_SUFFIX.length);
  return {
    chunks: [...kept, `${remaining.slice(0, room)}${TRUNCATION_SUFFIX}`],
    truncated: true,
  };
}

/**
 * Ordered pieces, each at most `maxLength`, separators kept with the text
 * that precedes them (so joining the pieces reproduces the input).
 */
function splitWithinLimit(text: string, maxLength: number): string[] {
  const pieces: string[] = [];
  // Paragraphs, then lines: the lookbehind keeps the break with its paragraph.
  for (const paragraph of text.split(/(?<=\n\n)/)) {
    for (const line of paragraph.split(/(?<=\n)/)) {
      for (let start = 0; start < line.length; start += maxLength) {
        pieces.push(line.slice(start, start + maxLength));
      }
    }
  }
  return pieces;
}

/** Greedily pack pieces into as few chunks as the limit allows. */
function packPieces(pieces: readonly string[], maxLength: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current.length > 0 && current.length + piece.length > maxLength) {
      chunks.push(current);
      current = "";
    }
    current += piece;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

// Private-use sentinels: characters that cannot occur in agent output, used
// to keep already-converted spans out of the later rules.
const BOLD_MARK = "\uE000";
const INLINE_CODE_PREFIX = "\uE001";
const INLINE_CODE_SUFFIX = "\uE002";

/**
 * Map the agent's markdown onto WhatsApp's formatting. Deliberately light:
 * headings become bold lines, list markers become bullets, links show their
 * URL, markdown bold/italic/strike/code become WhatsApp's. Tables and any
 * other markdown pass through as plain text.
 */
export function toWhatsAppText(markdown: string): string {
  // Fenced code blocks are converted alone, so no prose rule touches them.
  const segments = markdown.split(/(```[\s\S]*?(?:```|$))/);
  return segments
    .map((segment, index) =>
      index % 2 === 1 ? normalizeFencedCode(segment) : convertProse(segment)
    )
    .join("");
}

/** Drop the language tag after the opening fence (WhatsApp has none). */
function normalizeFencedCode(block: string): string {
  return block.replace(/^```[^\n]*\n/, "```\n");
}

function convertProse(prose: string): string {
  const inlineCode: string[] = [];
  return prose
    .split("\n")
    .map((line) => convertLine(line))
    .join("\n")
    .replace(/!\[([^\]\n]*)\]\(([^)\s]+)\)/g, "$2")
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, "$1 ($2)")
    .replace(/`([^`\n]+)`/g, (_match, code: string) => {
      inlineCode.push(`\`\`\`${code}\`\`\``);
      return `${INLINE_CODE_PREFIX}${inlineCode.length - 1}${INLINE_CODE_SUFFIX}`;
    })
    .replace(/\*\*([^*\n]+?)\*\*/g, `${BOLD_MARK}$1${BOLD_MARK}`)
    .replace(/__([^_\n]+?)__/g, `${BOLD_MARK}$1${BOLD_MARK}`)
    .replace(/\*([^*\n]+?)\*/g, "_$1_")
    .replace(/~~([^~\n]+?)~~/g, "~$1~")
    .replaceAll(BOLD_MARK, "*")
    .replace(
      new RegExp(`${INLINE_CODE_PREFIX}(\\d+)${INLINE_CODE_SUFFIX}`, "g"),
      (_match, index: string) => inlineCode[Number(index)] ?? ""
    );
}

function convertLine(line: string): string {
  const heading = /^(#{1,6})\s+(.*)$/.exec(line);
  if (heading) {
    const [, , title] = heading;
    // A heading becomes a bold line. Marked with the bold sentinel so the
    // inline italic rule (run over the whole text) cannot un-bold it.
    return `${BOLD_MARK}${title ?? ""}${BOLD_MARK}`;
  }
  // List markers become bullets (before the inline rules, so a "* " bullet
  // is never mistaken for italic).
  return line.replace(/^(\s*)[-*]\s+/, "$1• ");
}

/**
 * STOP spoken in a voice note (probe finding F5): the transcription of a
 * standalone "stop", in any case, with whatever punctuation the transcriber
 * adds. Deliberately STRICT — a looser match would revoke consent on "stop
 * the build" — and exactly as strict as the text rule (stop.ts): the speech
 * must be the keyword alone.
 */
export function isStopWhatsAppTranscript(transcript: string): boolean {
  return transcript.replace(/[^A-Za-z]/g, "").toLowerCase() === "stop";
}

/**
 * The honest replies the system (not an agent) sends a teammate. Each is one
 * WhatsApp message. Silence is only for unknown senders; a bound teammate
 * always learns what happened.
 */
export const WHATSAPP_AGENT_CHAT_REPLIES = {
  /** No WhatsApp Agent could be resolved for the workspace. */
  noAgent:
    "Uday could not answer your message: no agent is set up to reply on WhatsApp for your workspace. Ask a workspace admin to choose a WhatsApp Agent under Settings, Integrations, WhatsApp.",
  /** The agent message ended in an error. */
  agentError:
    "Something went wrong while your agent was answering. Please try again, or continue the conversation in Uday.",
  /** The agent message was stopped or interrupted before finishing. */
  agentStopped:
    "Your request was stopped before the agent finished. Please try again.",
  /** The turn hit its wait limit while the agent was still running. */
  stillWorking:
    "Still working on your request — it is taking longer than usual. The answer will appear in your Uday conversation; new messages wait until this run finishes.",
  /** The sender's previous turn is still in flight after the busy wait. */
  conversationBusy:
    "Your previous request is still in progress (it may be waiting for approval in Uday). Send your message again once it finishes.",
  /** The agent could not be started for this sender (a plan limit, a tool...). */
  postFailed:
    "Uday could not start your agent for this message right now. Please try again later, or continue the conversation in Uday.",
  /** The agent finished without a written answer (it only acted). */
  agentNoReply:
    "Your agent finished this request without a written reply. You can see what it did in your Uday conversation.",
  /** An attachment could not be opened (its download or storage failed). */
  mediaUnavailable:
    "Uday couldn't open the attachment you sent. Please try sending it again, or add it to the conversation in Uday.",
  /**
   * A voice note with no transcript (transcription is unavailable or turned
   * off for the workspace). It is refused, not answered: a spoken STOP could
   * not be checked for.
   */
  voiceNoteUntranscribed:
    "Uday couldn't transcribe your voice note, so it can't answer it. Please type your message instead.",
} as const;

/** An attachment type two-way chat cannot open yet (names the MIME type). */
export function whatsappUnsupportedMediaNotice(mimeType: string): string {
  return `Uday can't open "${mimeType}" attachments yet. Please send a voice note, a photo or a document.`;
}

/** A message type two-way chat does not read yet (video, sticker, location...). */
export function whatsappUnsupportedTypeNotice(messageType: string): string {
  return `Uday can't read "${messageType}" messages yet. Please send text, a voice note, a photo or a document.`;
}

/** The placeholder a media inbound contributes to the user message. */
export function whatsappMediaMessageText({
  kind,
  caption,
  filename,
}: {
  kind: "voice_note" | "image" | "document";
  caption: string | null;
  filename: string | null;
}): string {
  const label =
    kind === "voice_note"
      ? "Voice note"
      : kind === "image"
        ? "Photo"
        : `Document: ${filename ?? "attachment"}`;
  const trimmedCaption = caption?.trim() ?? "";
  return trimmedCaption.length > 0 ? `${label} — ${trimmedCaption}` : label;
}
