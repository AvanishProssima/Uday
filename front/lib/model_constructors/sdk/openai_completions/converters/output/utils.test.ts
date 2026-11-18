// @vitest-environment node

import { rawOutputToEvents } from "@app/lib/model_constructors/sdk/openai_completions/converters/output/utils";
import type { EndpointMetadata } from "@app/lib/model_constructors/types/endpoint_metadata";
import { LITELLM_HOST } from "@app/lib/model_constructors/types/hosts";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLM47FLASH } from "@app/lib/model_constructors/types/models";
import type { ModelResponseEvent } from "@app/lib/model_constructors/types/output/events";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { describe, expect, it } from "vitest";

const metadata: EndpointMetadata = {
  lab: BEDROCK_LAB,
  host: LITELLM_HOST,
  region: GLOBAL,
  model: GLM47FLASH,
};

// Minimal chat-completion chunk builder: one choice, OpenAI streaming shape.
function chunk(
  delta: ChatCompletionChunk["choices"][number]["delta"],
  finishReason: ChatCompletionChunk["choices"][number]["finish_reason"] = null,
  extra: Partial<ChatCompletionChunk> = {}
): ChatCompletionChunk {
  return {
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 0,
    model: GLM47FLASH,
    choices: [{ index: 0, finish_reason: finishReason, delta }],
    ...extra,
  };
}

async function collect(
  chunks: ChatCompletionChunk[]
): Promise<ModelResponseEvent[]> {
  const events: ModelResponseEvent[] = [];
  async function* stream(): AsyncGenerator<ChatCompletionChunk> {
    yield* chunks;
  }
  for await (const event of rawOutputToEvents(stream(), metadata)) {
    events.push(event);
  }
  return events;
}

describe("rawOutputToEvents", () => {
  // Byte-captured from the live LiteLLM/Bedrock proxy 2026-11-18: a FORCED
  // tool call (tool_choice names the function) streams as tool_calls deltas
  // terminated by finish_reason "stop" — not "tool_calls". The schedule
  // generator (runMultiActionsAgent + forceToolCall) resolves to glm-4-7-flash
  // and its set_schedule call was silently dropped on this shape, surfacing as
  // "Unable to generate a schedule. Please try rephrasing." for every input.
  it("emits complete tool calls when the stream ends with finish_reason stop (forced tool call, LiteLLM/Bedrock shape)", async () => {
    const events = await collect([
      chunk({}),
      chunk({
        tool_calls: [
          {
            id: "tooluse_K8uEDUjNaawYKSW4od92QG",
            type: "function",
            index: 0,
            function: { name: "set_schedule", arguments: "" },
          },
        ],
      }),
      chunk({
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
      }),
      chunk({}, "stop"),
      chunk({}),
      chunk({}, null, {
        usage: {
          prompt_tokens: 1450,
          completion_tokens: 23,
          total_tokens: 1473,
        },
      }),
    ]);

    const toolCall = events.find((e) => e.type === "tool_call");
    expect(toolCall).toBeDefined();
    expect(toolCall).toEqual({
      type: "tool_call",
      content: {
        id: "tooluse_K8uEDUjNaawYKSW4od92QG",
        name: "set_schedule",
        arguments: {
          cron: "0 9 * * *",
          timezone: "Asia/Calcutta",
          type: "cron",
        },
      },
      metadata,
    });
    // The call must also reach the aggregated contents (actions are read from
    // there downstream).
    const success = events.find((e) => e.type === "success");
    expect(success).toBeDefined();
    const aggregated =
      success?.type === "success" ? success.content.aggregated : [];
    expect(aggregated).toEqual([
      {
        type: "tool_call",
        content: {
          id: "tooluse_K8uEDUjNaawYKSW4od92QG",
          name: "set_schedule",
          arguments: {
            cron: "0 9 * * *",
            timezone: "Asia/Calcutta",
            type: "cron",
          },
        },
        metadata,
      },
    ]);
  });

  it("keeps text-only stop streams text-only", async () => {
    const events = await collect([
      chunk({ content: "Hello" }),
      chunk({}, "stop"),
    ]);

    expect(events.filter((e) => e.type === "tool_call")).toEqual([]);
    const text = events.find((e) => e.type === "text");
    expect(text).toBeDefined();
  });

  it("still drops incomplete tool calls on stop (no id or name)", async () => {
    // A truncated stream: argument deltas arrived but the id/name chunk never
    // did. Emitting a call without identity would corrupt action handling.
    const events = await collect([
      chunk({
        tool_calls: [
          {
            type: "function",
            index: 0,
            function: { arguments: '{"cron":"0 9' },
          },
        ],
      }),
      chunk({}, "stop"),
    ]);

    expect(events.filter((e) => e.type === "tool_call")).toEqual([]);
  });

  it("still emits tool calls on finish_reason tool_calls (regression lock)", async () => {
    const events = await collect([
      chunk({
        tool_calls: [
          {
            id: "tooluse_reg1",
            type: "function",
            index: 0,
            function: { name: "set_schedule", arguments: "{}" },
          },
        ],
      }),
      chunk({}, "tool_calls"),
    ]);

    expect(events.filter((e) => e.type === "tool_call")).toHaveLength(1);
  });
});
