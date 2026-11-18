// @vitest-environment node

import {
  type DsmlSegment,
  DsmlStreamFilter,
  type DsmlToolCall,
  extractDsmlToolCallEvents,
  parseDsmlBlock,
} from "@app/lib/model_constructors/stream/clients/dsml";
import { BedrockGlm47FlashGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_glm_4_7_flash_global_litellm";
import { ZAiGlmFiveDotThreeGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_z_ai";
import type { EndpointMetadata } from "@app/lib/model_constructors/types/endpoint_metadata";
import { LITELLM_HOST } from "@app/lib/model_constructors/types/hosts";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLM5, GLM47FLASH } from "@app/lib/model_constructors/types/models";
import type { ModelResponseEvent } from "@app/lib/model_constructors/types/output/events";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { describe, expect, it } from "vitest";

// GLM-5's native tool-call serialization leaks into the text stream when the
// serving stack does not lift it into structured tool_calls (observed live on
// Bedrock/LiteLLM 2026-10-20). Markers use U+FF5C FULLWIDTH VERTICAL LINE.
const OPEN = "<｜DSML｜function_calls>";
const CLOSE = "</｜DSML｜function_calls>";

const metadata: EndpointMetadata = {
  lab: BEDROCK_LAB,
  host: LITELLM_HOST,
  region: GLOBAL,
  model: GLM5,
};

function invoke(name: string, params: string): string {
  return `<｜DSML｜invoke name="${name}">\n${params}\n</｜DSML｜invoke>`;
}

function param(name: string, value: string, stringAttr?: string): string {
  const attr = stringAttr === undefined ? "" : ` string="${stringAttr}"`;
  return `<｜DSML｜parameter name="${name}"${attr}>${value}</｜DSML｜parameter>`;
}

function textEvent(
  value: string
): Extract<ModelResponseEvent, { type: "text" }> {
  return { type: "text", content: { value }, metadata };
}

function textDeltaEvent(
  value: string
): Extract<ModelResponseEvent, { type: "text_delta" }> {
  return { type: "text_delta", content: { value }, metadata };
}

async function* streamOf(
  events: ModelResponseEvent[]
): AsyncGenerator<ModelResponseEvent> {
  yield* events;
}

async function collect(
  events: ModelResponseEvent[]
): Promise<ModelResponseEvent[]> {
  const out: ModelResponseEvent[] = [];
  for await (const e of extractDsmlToolCallEvents(streamOf(events), metadata)) {
    out.push(e);
  }
  return out;
}

describe("parseDsmlBlock", () => {
  it("parses string and typed parameters", () => {
    const block = {
      raw: `${OPEN}\n${invoke(
        "list_tasks",
        [
          param("podUri", "https://x/pods/eng", "true"),
          param("dueWithinHours", "48", "false"),
          param("verbose", "true"),
        ].join("\n")
      )}\n${CLOSE}`,
      complete: true,
    };
    expect(parseDsmlBlock(block)).toEqual<DsmlToolCall[]>([
      {
        name: "list_tasks",
        arguments: {
          podUri: "https://x/pods/eng",
          dueWithinHours: 48,
          verbose: true,
        },
      },
    ]);
  });

  it("falls back to the literal string when a non-string parameter is not valid JSON", () => {
    const block = {
      raw: `${OPEN}\n${invoke(
        "search",
        param("query", "tender 2026 not json", "false")
      )}\n${CLOSE}`,
      complete: true,
    };
    expect(parseDsmlBlock(block)).toEqual<DsmlToolCall[]>([
      { name: "search", arguments: { query: "tender 2026 not json" } },
    ]);
  });

  it("parses the JSON-payload invoke variant", () => {
    const block = {
      raw: `${OPEN}\n<｜DSML｜invoke name="get_weather">\n{"city": "杭州", "days": 3}\n</｜DSML｜invoke>\n${CLOSE}`,
      complete: true,
    };
    expect(parseDsmlBlock(block)).toEqual<DsmlToolCall[]>([
      { name: "get_weather", arguments: { city: "杭州", days: 3 } },
    ]);
  });

  it("parses wrapper-less invokes", () => {
    const block = {
      raw: invoke("noop", param("id", "42", "true")),
      complete: true,
    };
    expect(parseDsmlBlock(block)).toEqual<DsmlToolCall[]>([
      { name: "noop", arguments: { id: "42" } },
    ]);
  });

  it("parses parallel invokes in one wrapper", () => {
    const block = {
      raw: `${OPEN}\n${invoke("a", param("x", "1", "true"))}\n${invoke(
        "b",
        param("y", "2", "true")
      )}\n${CLOSE}`,
      complete: true,
    };
    expect(parseDsmlBlock(block).map((c) => c.name)).toEqual(["a", "b"]);
  });

  it("returns no calls for a complete block without invokes", () => {
    const block = { raw: `${OPEN}\n${CLOSE}`, complete: true };
    expect(parseDsmlBlock(block)).toEqual([]);
  });

  it("keeps only complete invokes from a truncated block", () => {
    const truncated = `${OPEN}\n${invoke(
      "a",
      param("x", "1", "true")
    )}\n<｜DSML｜invoke name="b">\n<｜DSML｜parameter na`;
    expect(parseDsmlBlock({ raw: truncated, complete: false })).toEqual([
      { name: "a", arguments: { x: "1" } },
    ]);
  });

  it("unwraps a sole arguments-wrapper object", () => {
    const block = {
      raw: `${OPEN}\n<｜DSML｜invoke name="f">\n{"arguments": {"real": "arg"}}\n</｜DSML｜invoke>\n${CLOSE}`,
      complete: true,
    };
    expect(parseDsmlBlock(block)).toEqual<DsmlToolCall[]>([
      { name: "f", arguments: { real: "arg" } },
    ]);
  });
});

describe("DsmlStreamFilter", () => {
  // Feeds `text` through the filter in chunks of `size` characters and returns
  // everything the filter produced (text segments joined; blocks in order).
  function run(text: string, size: number) {
    const filter = new DsmlStreamFilter();
    let out = "";
    const blocks: string[] = [];
    const consume = (res: { segments: DsmlSegment[] }) => {
      for (const segment of res.segments) {
        if (segment.type === "text") {
          out += segment.value;
        } else {
          blocks.push(segment.block.raw);
        }
      }
    };
    for (let i = 0; i < text.length; i += size) {
      consume(filter.push(text.slice(i, i + size)));
    }
    consume(filter.flush());
    return { out, blocks };
  }

  it("streams plain text through untouched at any chunk size", () => {
    const text = "Let me check which Pod I'm in. 2 < 3 and a < b fine.";
    for (const size of [1, 2, 3, 5, 7, 64]) {
      expect(run(text, size).out).toBe(text);
      expect(run(text, size).blocks).toEqual([]);
    }
  });

  it("captures a block split across arbitrary chunk boundaries", () => {
    const block = `${OPEN}\n${invoke(
      "list_pods",
      param("workspace", "ws-1", "true")
    )}\n${CLOSE}`;
    const text = `Checking pods.\n${block}\nNow I have the URI.`;
    for (const size of [1, 2, 3, 5, 7, 11, 64]) {
      const { out, blocks } = run(text, size);
      expect(out).toBe("Checking pods.\n\nNow I have the URI.");
      expect(blocks).toEqual([block]);
    }
  });

  it("captures two sequential blocks", () => {
    const b1 = `${OPEN}\n${invoke("a", "")}\n${CLOSE}`;
    const b2 = `${OPEN}\n${invoke("b", "")}\n${CLOSE}`;
    const { out, blocks } = run(`x${b1}mid${b2}y`, 3);
    expect(out).toBe("xmidy");
    expect(blocks).toEqual([b1, b2]);
  });

  it("passes through unknown DSML tags as literal text", () => {
    const { out, blocks } = run("before <｜DSML｜thinking> hmm", 4);
    expect(out).toBe("before <｜DSML｜thinking> hmm");
    expect(blocks).toEqual([]);
  });

  // The exact production shape (deepseek-chat via litellm, 2026-10-20): the
  // model emits a dangling DSML wrapper opener as a false start, then the real
  // tool call lifts natively. The opener line must vanish from the visible
  // text without touching the narration.
  it("drops a dangling wrapper opener at end of stream", () => {
    const text =
      "Now let me list members to get user information:\n\n<｜DSML｜function_calls";
    for (const size of [3, 17, 200]) {
      const { out, blocks } = run(text, size);
      expect(out).toBe("Now let me list members to get user information:\n\n");
      expect(blocks).toEqual(["<｜DSML｜function_calls"]);
    }
  });

  it("reports an incomplete block at flush", () => {
    const filter = new DsmlStreamFilter();
    const res = filter.push(`text ${OPEN}\n<｜DSML｜invoke name="a"`);
    expect(res.segments).toEqual([{ type: "text", value: "text " }]);
    const final = filter.flush();
    expect(final.segments).toEqual([
      {
        type: "block",
        block: { raw: `${OPEN}\n<｜DSML｜invoke name="a"`, complete: false },
      },
    ]);
  });
});

describe("extractDsmlToolCallEvents", () => {
  it("converts a DSML block in the text stream into tool call events", async () => {
    const narration1 = "I'll run the daily standup drill. ";
    const narration2 = "Now I have the correct Pod URI.";
    const block = `${OPEN}\n${invoke(
      "list_tasks",
      param("dueWithinHours", "48", "false")
    )}\n${CLOSE}`;
    const rawText = narration1 + block + narration2;

    const events = await collect([
      { type: "response_id", content: { responseId: "resp_1" }, metadata },
      textDeltaEvent(narration1),
      textDeltaEvent(block),
      textDeltaEvent(narration2),
      textEvent(rawText),
      {
        type: "token_usage",
        content: {
          cacheCreated: 0,
          longCacheCreated: 0,
          shortCacheCreated: 0,
          cacheHit: 0,
          standardInput: 10,
          totalOutput: 20,
        },
        metadata,
      },
      {
        type: "success",
        content: { aggregated: [textEvent(rawText)] },
        metadata,
      },
    ]);

    expect(events.map((e) => e.type)).toEqual([
      "response_id",
      "text_delta",
      "text_delta",
      "text",
      "token_usage",
      "tool_call_started",
      "tool_call",
      "success",
    ]);

    const deltas = events
      .filter(
        (e): e is Extract<ModelResponseEvent, { type: "text_delta" }> =>
          e.type === "text_delta"
      )
      .map((e) => e.content.value)
      .join("");
    expect(deltas).toBe(narration1 + narration2);
    expect(deltas).not.toContain("DSML");

    const text = events.find(
      (e): e is Extract<ModelResponseEvent, { type: "text" }> =>
        e.type === "text"
    );
    expect(text?.content.value).toBe(narration1 + narration2);

    const toolCall = events.find(
      (e): e is Extract<ModelResponseEvent, { type: "tool_call" }> =>
        e.type === "tool_call"
    );
    expect(toolCall?.content).toEqual({
      id: expect.stringMatching(/^dsml_/),
      name: "list_tasks",
      arguments: { dueWithinHours: 48 },
    });

    const success = events.find(
      (e): e is Extract<ModelResponseEvent, { type: "success" }> =>
        e.type === "success"
    );
    expect(success?.content.aggregated.map((e) => e.type)).toEqual([
      "text",
      "tool_call",
    ]);
  });

  it("keeps narration emitted between two blocks", async () => {
    const b1 = `${OPEN}\n${invoke("a", param("x", "1", "true"))}\n${CLOSE}`;
    const b2 = `${OPEN}\n${invoke("b", param("y", "2", "true"))}\n${CLOSE}`;
    const events = await collect([
      textDeltaEvent(`first ${b1}`),
      textDeltaEvent(" narration between calls "),
      textDeltaEvent(b2),
      textEvent(`first ${b1} narration between calls ${b2}`),
      { type: "success", content: { aggregated: [] }, metadata },
    ]);
    expect(events.filter((e) => e.type === "tool_call")).toHaveLength(2);
    const deltas = events
      .filter(
        (e): e is Extract<ModelResponseEvent, { type: "text_delta" }> =>
          e.type === "text_delta"
      )
      .map((e) => e.content.value)
      .join("");
    expect(deltas).toBe("first  narration between calls ");
  });

  it("passes native tool_call events through and into the aggregate", async () => {
    const nativeCall: Extract<ModelResponseEvent, { type: "tool_call" }> = {
      type: "tool_call",
      content: { id: "call_native", name: "native_tool", arguments: {} },
      metadata,
    };
    // Realistic native ordering: the parent flushes text before tool calls.
    const events = await collect([
      textDeltaEvent("hi"),
      textEvent("hi"),
      nativeCall,
      { type: "success", content: { aggregated: [nativeCall] }, metadata },
    ]);
    expect(events.filter((e) => e.type === "tool_call")).toHaveLength(1);
    const success = events.find(
      (e): e is Extract<ModelResponseEvent, { type: "success" }> =>
        e.type === "success"
    );
    expect(success?.content.aggregated.map((e) => e.type)).toEqual([
      "text",
      "tool_call",
    ]);
  });

  it("emits synthetic calls even when the parent never flushes text", async () => {
    const block = `${OPEN}\n${invoke("only", param("q", "x", "true"))}\n${CLOSE}`;
    const events = await collect([
      textDeltaEvent(block),
      { type: "success", content: { aggregated: [] }, metadata },
    ]);
    expect(events.map((e) => e.type)).toEqual([
      "tool_call_started",
      "tool_call",
      "success",
    ]);
  });

  it("keeps a false-positive complete block as visible text", async () => {
    const quoted = `${OPEN}\n${CLOSE}`;
    const text = `The DSML format is: ${quoted} — used for tool calls.`;
    const events = await collect([
      textDeltaEvent(text),
      textEvent(text),
      { type: "success", content: { aggregated: [] }, metadata },
    ]);
    const outText = events
      .filter(
        (e): e is Extract<ModelResponseEvent, { type: "text" }> =>
          e.type === "text"
      )
      .map((e) => e.content.value)
      .join("");
    expect(outText).toBe(text);
    expect(events.filter((e) => e.type === "tool_call")).toHaveLength(0);
  });

  it("stops forwarding after an error event", async () => {
    const error: Extract<ModelResponseEvent, { type: "error" }> = {
      type: "error",
      content: { type: "stream_error", message: "boom" },
      metadata,
    };
    const events = await collect([
      error,
      { type: "success", content: { aggregated: [] }, metadata },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("error");
  });
});

describe("DsmlZAiStream", () => {
  // The Z.ai endpoint chain composes ZAiStream's chunk→event conversion with
  // the DSML extractor; these tests drive the composition with the production
  // byte shapes (no live API) so a wiring regression cannot ship silently.
  function zaiChunk(content: string): ChatCompletionChunk {
    return {
      id: "chatcmpl-zai-test",
      object: "chat.completion.chunk",
      created: 0,
      model: "glm-5.3",
      choices: [{ index: 0, finish_reason: null, delta: { content } }],
    };
  }

  function zaiFinishChunk(): ChatCompletionChunk {
    return {
      id: "chatcmpl-zai-test",
      object: "chat.completion.chunk",
      created: 0,
      model: "glm-5.3",
      choices: [{ index: 0, finish_reason: "stop", delta: {} }],
    };
  }

  async function* chunksOf(
    parts: string[]
  ): AsyncGenerator<ChatCompletionChunk> {
    for (const part of parts) {
      yield zaiChunk(part);
    }
    yield zaiFinishChunk();
  }

  async function collectZaiEvents(
    endpoint: ZAiGlmFiveDotThreeGlobalZaiStream,
    parts: string[]
  ): Promise<ModelResponseEvent[]> {
    const events: ModelResponseEvent[] = [];
    for await (const event of endpoint.rawStreamOutputToEvents(
      chunksOf(parts)
    )) {
      events.push(event);
    }
    return events;
  }

  it("lifts a production DSML block out of the Z.ai text stream into tool calls", async () => {
    const endpoint = new ZAiGlmFiveDotThreeGlobalZaiStream({
      ZAI_API_KEY: "test",
    });
    const narration1 = "I'll run the daily standup drill. ";
    const narration2 = "Now I have the correct Pod URI.";
    const block = `${OPEN}\n${invoke(
      "list_tasks",
      param("dueWithinHours", "48", "false")
    )}\n${CLOSE}`;

    const events = await collectZaiEvents(endpoint, [
      narration1,
      block,
      narration2,
    ]);

    const deltas = events
      .filter(
        (e): e is Extract<ModelResponseEvent, { type: "text_delta" }> =>
          e.type === "text_delta"
      )
      .map((e) => e.content.value)
      .join("");
    expect(deltas).toBe(narration1 + narration2);
    expect(deltas).not.toContain("DSML");

    const toolCall = events.find(
      (e): e is Extract<ModelResponseEvent, { type: "tool_call" }> =>
        e.type === "tool_call"
    );
    expect(toolCall).toBeDefined();
    expect(toolCall?.content.id).toContain("dsml_");
    expect(toolCall?.content.name).toBe("list_tasks");
    expect(toolCall?.content.arguments).toEqual({ dueWithinHours: 48 });
  });

  it("strips the production dangling-opener false-start from visible text", async () => {
    const endpoint = new ZAiGlmFiveDotThreeGlobalZaiStream({
      ZAI_API_KEY: "test",
    });
    // Exact production shape (deepseek-chat via litellm, 2026-10-20): the
    // narration text ends with an unclosed opener right before a native call.
    const narration =
      "Now let me list members to get user information:\n\n<｜DSML｜function_calls";

    const events = await collectZaiEvents(endpoint, [narration]);

    const allText = events
      .filter(
        (e): e is Extract<ModelResponseEvent, { type: "text_delta" }> =>
          e.type === "text_delta"
      )
      .map((e) => e.content.value)
      .join("");
    expect(allText).not.toContain("DSML");

    const toolCalls = events.filter((e) => e.type === "tool_call");
    expect(toolCalls).toHaveLength(0);
  });
});

describe("DsmlLiteLLMStream", () => {
  // The LiteLLM endpoint chain composes the OpenAI-completions chunk→event
  // conversion with the DSML extractor. This drives the production glm-4.7-flash
  // endpoint with the byte-captured FORCED tool-call shape (schedule generator,
  // 2026-11-18): native tool_calls deltas terminated by finish_reason "stop".
  // It locks two layers at once — the converter must materialize the call on
  // "stop", and the extractor must pass the native call through untouched
  // instead of re-swallowing it.
  function litellmChunk(
    delta: ChatCompletionChunk["choices"][number]["delta"],
    finishReason: ChatCompletionChunk["choices"][number]["finish_reason"] = null
  ): ChatCompletionChunk {
    return {
      id: "chatcmpl-190715aa-804d-4c50-a73d-7797cc595b5e",
      object: "chat.completion.chunk",
      created: 0,
      model: GLM47FLASH,
      choices: [{ index: 0, finish_reason: finishReason, delta }],
    };
  }

  it("emits the forced set_schedule call ending with finish_reason stop (production bytes)", async () => {
    const endpoint = new BedrockGlm47FlashGlobalLiteLLMStream({
      LITELLM_API_KEY: "test",
    });
    async function* chunks(): AsyncGenerator<ChatCompletionChunk> {
      yield litellmChunk({});
      yield litellmChunk({
        tool_calls: [
          {
            id: "tooluse_K8uEDUjNaawYKSW4od92QG",
            type: "function",
            index: 0,
            function: { name: "set_schedule", arguments: "" },
          },
        ],
      });
      yield litellmChunk({
        tool_calls: [
          {
            type: "function",
            index: 0,
            function: {
              arguments:
                '{"cron":"0 9 * * *","timezone":"Asia/Calcutta","type":"cron"}',
            },
          },
        ],
      });
      yield litellmChunk({}, "stop");
    }

    const events: ModelResponseEvent[] = [];
    for await (const event of endpoint.rawStreamOutputToEvents(chunks())) {
      events.push(event);
    }

    const toolCall = events.find(
      (e): e is Extract<ModelResponseEvent, { type: "tool_call" }> =>
        e.type === "tool_call"
    );
    expect(toolCall).toBeDefined();
    expect(toolCall?.content).toEqual({
      id: "tooluse_K8uEDUjNaawYKSW4od92QG",
      name: "set_schedule",
      arguments: {
        cron: "0 9 * * *",
        timezone: "Asia/Calcutta",
        type: "cron",
      },
    });
    // The native id must survive (not be rewritten to a dsml_N id): the
    // extractor only synthesizes ids for calls IT lifted out of text.
    expect(toolCall?.content.id).toBe("tooluse_K8uEDUjNaawYKSW4od92QG");
    const success = events.find(
      (e): e is Extract<ModelResponseEvent, { type: "success" }> =>
        e.type === "success"
    );
    expect(success?.content.aggregated).toContainEqual(toolCall);
  });
});
