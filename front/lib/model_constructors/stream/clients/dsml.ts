import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import { ZAiStream } from "@app/lib/model_constructors/stream/clients/zai";
import type { EndpointMetadata } from "@app/lib/model_constructors/types/endpoint_metadata";
import type {
  ModelResponseEvent,
  ReasoningEvent,
  TextEvent,
  ToolCallEvent,
} from "@app/lib/model_constructors/types/output/events";
import { assertNever } from "@app/types/shared/utils/assert_never";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";

// GLM-family models serialize tool calls in their native DSML markup. When the
// serving stack fails to lift that markup into structured tool_calls (observed
// live on Bedrock Converse via the LiteLLM proxy, 2026-10-20) it leaks into the
// text stream and renders as raw `<｜DSML｜function_calls>` in the chat while
// no tool runs. This module parses the markup back into tool call events.
//
// Grammar (mirrors vLLM's deepseek_v32/v4 DSML parsers, the reference
// implementation — markers use U+FF5C FULLWIDTH VERTICAL LINE, not ASCII |):
//
//   <｜DSML｜function_calls>            (wrapper; `tool_calls`, `toolcalls` and
//   <｜DSML｜invoke name="func_name">    `tool` spellings are also accepted,
//   <｜DSML｜parameter name="p"          as are wrapper-less invokes)
//     string="true">value</｜DSML｜parameter>
//   </｜DSML｜invoke>
//   </｜DSML｜function_calls>
//
// `string="true"` keeps the value as a literal string; otherwise the value is
// JSON-parsed with a fallback to the literal string. An invoke may also carry a
// raw JSON payload instead of parameter tags.

const DSML_MARK = "<｜DSML｜";
const INVOKE_OPENER = `${DSML_MARK}invoke`;
const INVOKE_END = "</｜DSML｜invoke>";

// Longest first so the compact `tool>` spelling never shadows `tool_calls>`.
const TOOL_BLOCKS: { opener: string; end: string }[] = [
  { opener: `${DSML_MARK}function_calls>`, end: "</｜DSML｜function_calls>" },
  { opener: `${DSML_MARK}tool_calls>`, end: "</｜DSML｜tool_calls>" },
  { opener: `${DSML_MARK}toolcalls>`, end: "</｜DSML｜toolcalls>" },
  { opener: `${DSML_MARK}tool>`, end: "</｜DSML｜tool>" },
];

const KNOWN_OPENERS = [...TOOL_BLOCKS.map((b) => b.opener), INVOKE_OPENER];

type OpenerVerdict =
  | { kind: "capture"; end: string }
  | { kind: "undecided" }
  | { kind: "unknown" };

// Classifies the text from a DSML marker onward. `undecided` means more text
// is needed to tell a known opener from an unknown tag.
function classifyOpener(head: string): OpenerVerdict {
  // Openers all end with `>`, so startsWith is an exact match.
  for (const { opener, end } of TOOL_BLOCKS) {
    if (head.startsWith(opener)) {
      return { kind: "capture", end };
    }
  }
  if (head.startsWith(`${INVOKE_OPENER} `)) {
    return { kind: "capture", end: INVOKE_END };
  }
  if (
    head === INVOKE_OPENER ||
    KNOWN_OPENERS.some((o) => o.startsWith(head) && o.length > head.length)
  ) {
    return { kind: "undecided" };
  }
  return { kind: "unknown" };
}

// Length of the longest suffix of `s` that is a proper prefix of DSML_MARK.
function partialMarkLength(s: string): number {
  const max = Math.min(DSML_MARK.length - 1, s.length);
  for (let k = max; k > 0; k--) {
    if (DSML_MARK.startsWith(s.slice(s.length - k))) {
      return k;
    }
  }
  return 0;
}

export type DsmlBlock = { raw: string; complete: boolean };

// Ordered output segments: text to surface (narration, in order) and captured
// markup blocks at the position they occurred.
export type DsmlSegment =
  | { type: "text"; value: string }
  | { type: "block"; block: DsmlBlock };

export type DsmlFilterResult = { segments: DsmlSegment[] };

// Streaming text filter: passes narration through, holds back any text that
// could still grow into a DSML marker, and captures complete markup blocks.
export class DsmlStreamFilter {
  private pending = "";
  // When capturing, `pending` holds the fragment from the opener onward.
  private captureEnd: string | null = null;

  push(delta: string): DsmlFilterResult {
    this.pending += delta;
    return this.drain(false);
  }

  // Call once at end of stream; an uncaptured block fragment is returned as an
  // incomplete block so complete invokes inside it can still be recovered.
  flush(): DsmlFilterResult {
    return this.drain(true);
  }

  private drain(atEnd: boolean): DsmlFilterResult {
    const segments: DsmlSegment[] = [];
    let text = "";
    const flushText = () => {
      if (text) {
        segments.push({ type: "text", value: text });
        text = "";
      }
    };
    while (true) {
      if (this.captureEnd !== null) {
        const endIdx = this.pending.indexOf(this.captureEnd);
        if (endIdx >= 0) {
          flushText();
          segments.push({
            type: "block",
            block: {
              raw: this.pending.slice(0, endIdx + this.captureEnd.length),
              complete: true,
            },
          });
          this.pending = this.pending.slice(endIdx + this.captureEnd.length);
          this.captureEnd = null;
          continue;
        }
        if (atEnd) {
          flushText();
          segments.push({
            type: "block",
            block: { raw: this.pending, complete: false },
          });
          this.pending = "";
          this.captureEnd = null;
        }
        return { segments };
      }

      const markIdx = this.pending.indexOf(DSML_MARK);
      if (markIdx >= 0) {
        text += this.pending.slice(0, markIdx);
        this.pending = this.pending.slice(markIdx);
        const verdict = classifyOpener(this.pending);
        if (verdict.kind === "capture") {
          // Surface the narration before the block now: while capturing, the
          // only early return happens in the capture branch below.
          flushText();
          this.captureEnd = verdict.end;
          continue;
        }
        if (verdict.kind === "undecided") {
          flushText();
          if (atEnd) {
            // A dangling opener at end of stream (the observed production
            // leak: the model emits `<｜DSML｜function_calls` as a false
            // start and the real tool call lifts natively). Return it as an
            // incomplete block: complete invokes inside are recovered, and a
            // zero-invoke fragment is dropped by the caller instead of
            // rendering as junk text.
            segments.push({
              type: "block",
              block: { raw: this.pending, complete: false },
            });
            this.pending = "";
          }
          return { segments };
        }
        // Unknown DSML tag: not tool-call markup, emit the marker verbatim.
        text += DSML_MARK;
        this.pending = this.pending.slice(DSML_MARK.length);
        continue;
      }

      if (atEnd) {
        text += this.pending;
        this.pending = "";
        flushText();
        return { segments };
      }
      // Hold back a suffix that could still grow into a DSML marker.
      const hold = partialMarkLength(this.pending);
      text += this.pending.slice(0, this.pending.length - hold);
      this.pending = this.pending.slice(this.pending.length - hold);
      flushText();
      return { segments };
    }
  }
}

export type DsmlToolCall = {
  name: string;
  arguments: Record<string, unknown>;
};

const INVOKE_RE =
  /<｜DSML｜invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/｜DSML｜invoke>/g;
const PARAM_RE =
  /<｜DSML｜parameter\s+name="([^"]+)"(?:\s+string="([^"]*)")?\s*>([\s\S]*?)(?:<\/｜DSML｜parameter>|(?=<｜DSML｜parameter\s+name=))/g;

// Parses the tool calls inside a captured block. Only complete invokes are
// returned, so a truncated block yields its finished calls and drops the
// partial trailing one. A complete block with zero invokes is prose about
// DSML, not a tool call (the caller keeps it as visible text).
export function parseDsmlBlock(block: DsmlBlock): DsmlToolCall[] {
  const calls: DsmlToolCall[] = [];
  for (const match of block.raw.matchAll(INVOKE_RE)) {
    calls.push({
      name: match[1],
      arguments: parseInvokeBody(match[2]),
    });
  }
  return calls;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// GLM sometimes wraps the real arguments under a sole `arguments`/`input` key
// (same unwrapping as vLLM's _unwrap_wrapper_args).
function unwrapWrapperArgs(
  args: Record<string, unknown>
): Record<string, unknown> {
  for (const wrapper of ["arguments", "input"]) {
    const keys = Object.keys(args);
    if (keys.length !== 1 || keys[0] !== wrapper) {
      continue;
    }
    let inner = args[wrapper];
    if (typeof inner === "string") {
      try {
        inner = JSON.parse(inner);
      } catch {
        return args;
      }
    }
    return isPlainObject(inner) ? inner : args;
  }
  return args;
}

function parseInvokeBody(body: string): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  let matched = false;
  for (const match of body.matchAll(PARAM_RE)) {
    matched = true;
    const name = match[1];
    const stringAttr = match[2];
    const rawValue = match[3];
    if (stringAttr === "true") {
      params[name] = rawValue;
      continue;
    }
    try {
      params[name] = JSON.parse(rawValue);
    } catch {
      params[name] = rawValue;
    }
  }
  if (matched) {
    return unwrapWrapperArgs(params);
  }
  const trimmed = body.trim();
  if (!trimmed) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isPlainObject(parsed) ? unwrapWrapperArgs(parsed) : {};
  } catch {
    return {};
  }
}

// Rewrites an endpoint's event stream: DSML markup is stripped from text
// events and the tool calls it encodes are re-emitted as real events (buffered
// until the parent's text flush, so narration stays before the actions in the
// persisted contents, mirroring the native text-then-tool_calls ordering).
export async function* extractDsmlToolCallEvents(
  events: AsyncGenerator<ModelResponseEvent>,
  metadata: EndpointMetadata
): AsyncGenerator<ModelResponseEvent> {
  const filter = new DsmlStreamFilter();
  const aggregated: (TextEvent | ReasoningEvent | ToolCallEvent)[] = [];
  const buffered: DsmlToolCall[] = [];
  let cleanText = "";

  // Runs one filter result: surfaces text in order, buffers the tool calls
  // each block encodes, and restores a complete block with no parseable
  // invokes as visible text (it is prose about DSML, not a tool call).
  const process = (res: DsmlFilterResult): string => {
    let text = "";
    for (const segment of res.segments) {
      if (segment.type === "text") {
        text += segment.value;
        continue;
      }
      const calls = parseDsmlBlock(segment.block);
      if (calls.length === 0 && segment.block.complete) {
        text += segment.block.raw;
      } else {
        buffered.push(...calls);
      }
    }
    return text;
  };

  for await (const event of events) {
    switch (event.type) {
      case "text_delta": {
        const text = process(filter.push(event.content.value));
        if (text) {
          cleanText += text;
          yield { type: "text_delta", content: { value: text }, metadata };
        }
        continue;
      }
      case "text": {
        // The parent flushes the RAW accumulated text (markup included); our
        // clean accumulation replaces it. Anything still held back is flushed.
        cleanText += process(filter.flush());
        if (cleanText) {
          const textEvent: TextEvent = {
            type: "text",
            content: { value: cleanText },
            metadata,
          };
          aggregated.push(textEvent);
          yield textEvent;
          cleanText = "";
        }
        continue;
      }
      case "reasoning":
      case "tool_call":
        aggregated.push(event);
        yield event;
        continue;
      case "success": {
        // The parent may end without a text flush (markup-only output).
        cleanText += process(filter.flush());
        if (cleanText) {
          const textEvent: TextEvent = {
            type: "text",
            content: { value: cleanText },
            metadata,
          };
          aggregated.push(textEvent);
          yield textEvent;
          cleanText = "";
        }
        let dsmlIndex = 0;
        for (const call of buffered) {
          dsmlIndex += 1;
          const id = `dsml_${dsmlIndex}`;
          yield {
            type: "tool_call_started",
            content: { id, index: dsmlIndex - 1, name: call.name },
            metadata,
          };
          const toolCallEvent: ToolCallEvent = {
            type: "tool_call",
            content: { id, name: call.name, arguments: call.arguments },
            metadata,
          };
          aggregated.push(toolCallEvent);
          yield toolCallEvent;
        }
        yield { type: "success", content: { aggregated }, metadata };
        continue;
      }
      case "error":
        yield event;
        return;
      case "response_id":
      case "reasoning_delta":
      case "tool_call_started":
      case "tool_call_delta":
      case "provider_passthrough":
      case "token_usage":
        yield event;
        continue;
      default:
        assertNever(event);
    }
  }
}

// GLM-family stream clients with DSML extraction wired in: markup the serving
// stack failed to translate into structured tool_calls is lifted into real
// tool call events and stripped from the visible text. Extend these instead of
// the plain clients for models that serialize tool calls in DSML.

export class DsmlLiteLLMStream extends LiteLLMStream {
  async *rawStreamOutputToEvents(
    raw: AsyncGenerator<ChatCompletionChunk>
  ): AsyncGenerator<ModelResponseEvent> {
    yield* extractDsmlToolCallEvents(
      super.rawStreamOutputToEvents(raw),
      this.metadata()
    );
  }
}

export class DsmlFireworksStream extends FireworksStream {
  async *rawStreamOutputToEvents(
    raw: AsyncGenerator<ChatCompletionChunk>
  ): AsyncGenerator<ModelResponseEvent> {
    yield* extractDsmlToolCallEvents(
      super.rawStreamOutputToEvents(raw),
      this.metadata()
    );
  }
}

// GLM on Z.ai's coding endpoint emits the same native DSML tool-call markup
// as the Fireworks/LiteLLM GLM hosts (fullwidth bars; see the DSML incident).
// Concrete subclass, same shape as DsmlFireworksStream.
export class DsmlZAiStream extends ZAiStream {
  async *rawStreamOutputToEvents(
    raw: AsyncGenerator<ChatCompletionChunk>
  ): AsyncGenerator<ModelResponseEvent> {
    yield* extractDsmlToolCallEvents(
      super.rawStreamOutputToEvents(raw),
      this.metadata()
    );
  }
}
