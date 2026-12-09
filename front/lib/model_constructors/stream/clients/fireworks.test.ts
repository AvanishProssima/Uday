// @vitest-environment node

import { MoonshotAiKimiK3GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k3_global_fireworks";
import type { Payload } from "@app/lib/model_constructors/types/input/messages";
import type {
  ChatCompletionAssistantMessageParam,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
} from "openai/resources/chat/completions";
import { describe, expect, it } from "vitest";

function assistantToolCalls(
  m: ChatCompletionMessageParam
): ChatCompletionMessageToolCall[] {
  if (m.role !== "assistant" || !("tool_calls" in m)) {
    return [];
  }
  const assistant = m as ChatCompletionAssistantMessageParam;
  return Array.isArray(assistant.tool_calls) ? assistant.tool_calls : [];
}

function functionToolCallsOf(
  m: ChatCompletionMessageParam
): { id: string; name: string }[] {
  return assistantToolCalls(m)
    .filter(
      (c): c is Extract<ChatCompletionMessageToolCall, { type: "function" }> =>
        c.type === "function"
    )
    .map((c) => ({ id: c.id, name: c.function.name }));
}

function makeCall(callId: string, toolName: string, path: string) {
  return {
    role: "assistant" as const,
    type: "tool_call_request" as const,
    content: {
      callId,
      toolName,
      arguments: JSON.stringify({ path }),
    },
  };
}

function makeResult(callId: string, toolName: string, text: string) {
  return {
    role: "user" as const,
    type: "tool_call_result" as const,
    content: {
      callId,
      toolName,
      parts: [{ type: "text" as const, text }],
      isError: false,
    },
  };
}

function build(payload: Payload): ChatCompletionMessageParam[] {
  const endpoint = new MoonshotAiKimiK3GlobalFireworksStream({
    FIREWORKS_API_KEY: "test",
  });
  return endpoint.buildRequestPayload(
    payload,
    MoonshotAiKimiK3GlobalFireworksStream.configSchema.parse({})
  ).messages;
}

describe("FireworksStream", () => {
  it("includes names when replaying parallel tool results", () => {
    const endpoint = new MoonshotAiKimiK3GlobalFireworksStream({
      FIREWORKS_API_KEY: "test",
    });
    const payload = endpoint.buildRequestPayload(
      {
        conversation: {
          system: [],
          messages: [
            {
              role: "assistant",
              type: "tool_call_request",
              content: {
                callId: "call_1",
                toolName: "first_tool",
                arguments: "{}",
              },
            },
            {
              role: "assistant",
              type: "tool_call_request",
              content: {
                callId: "call_2",
                toolName: "second_tool",
                arguments: "{}",
              },
            },
            {
              role: "user",
              type: "tool_call_result",
              content: {
                callId: "call_1",
                toolName: "first_tool",
                parts: [{ type: "text", text: "first result" }],
                isError: false,
              },
            },
            {
              role: "user",
              type: "tool_call_result",
              content: {
                callId: "call_2",
                toolName: "second_tool",
                parts: [{ type: "text", text: "second result" }],
                isError: false,
              },
            },
          ],
        },
      },
      MoonshotAiKimiK3GlobalFireworksStream.configSchema.parse({})
    );

    expect(payload.messages).toContainEqual({
      role: "tool",
      name: "first_tool",
      tool_call_id: "call_1",
      content: "first result",
    });
    expect(payload.messages).toContainEqual({
      role: "tool",
      name: "second_tool",
      tool_call_id: "call_2",
      content: "second result",
    });
  });

  it("merges consecutive parallel tool-call requests into one assistant message", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          {
            role: "user",
            type: "text",
            content: { value: "read the docs" },
          },
          makeCall("call_1", "files__cat", "pod-x/01.md"),
          makeCall("call_2", "files__cat", "pod-x/02.md"),
          makeCall("call_3", "files__cat", "pod-x/03.md"),
          makeResult("call_1", "files__cat", "doc one"),
          makeResult("call_2", "files__cat", "doc two"),
          makeResult("call_3", "files__cat", "doc three"),
        ],
      },
    });

    // No solo tool-call assistant messages may survive: Fireworks' Kimi K3
    // endpoint cannot resolve N grouped tool results against N split
    // single-call assistant messages ("need a resolvable tool name ... or
    // match a preceding assistant tool_call by order").
    const soloCalls = messages.filter(
      (m) => assistantToolCalls(m).length === 1
    );
    expect(soloCalls).toHaveLength(0);

    const assistantCallMessages = messages.filter(
      (m) => assistantToolCalls(m).length > 0
    );
    expect(assistantCallMessages).toHaveLength(1);
    const calls = functionToolCallsOf(assistantCallMessages[0]);
    expect(calls.map((c) => c.id)).toEqual(["call_1", "call_2", "call_3"]);
    expect(calls.map((c) => c.name)).toEqual([
      "files__cat",
      "files__cat",
      "files__cat",
    ]);

    // Results follow the merged message, in call order.
    const mergedIdx = messages.indexOf(assistantCallMessages[0]);
    const after = messages.slice(mergedIdx + 1);
    const toolIds = after
      .filter((m) => m.role === "tool")
      .map((m) => (m as { tool_call_id: string }).tool_call_id);
    expect(toolIds).toEqual(["call_1", "call_2", "call_3"]);
  });

  it("keeps a single tool-call request byte-identical", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          makeCall("call_1", "files__cat", "pod-x/01.md"),
          makeResult("call_1", "files__cat", "doc one"),
        ],
      },
    });

    expect(messages).toContainEqual({
      role: "assistant",
      tool_calls: [
        {
          id: "call_1",
          type: "function",
          function: {
            name: "files__cat",
            arguments: JSON.stringify({ path: "pod-x/01.md" }),
          },
        },
      ],
    });
    const soloCalls = messages.filter(
      (m) => assistantToolCalls(m).length === 1
    );
    expect(soloCalls).toHaveLength(1);
  });

  it("merges parallel calls to different tools but keeps text separate", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          {
            role: "assistant",
            type: "text",
            content: { value: "Reading both files now." },
          },
          makeCall("call_1", "files__cat", "pod-x/01.md"),
          makeCall("call_2", "web_search", "q"),
          makeResult("call_1", "files__cat", "doc one"),
          makeResult("call_2", "web_search", "hits"),
        ],
      },
    });

    expect(messages).toContainEqual({
      role: "assistant",
      content: "Reading both files now.",
    });
    const soloCalls = messages.filter(
      (m) => assistantToolCalls(m).length === 1
    );
    expect(soloCalls).toHaveLength(0);
    const assistantCallMessages = messages.filter(
      (m) => assistantToolCalls(m).length > 0
    );
    expect(assistantCallMessages).toHaveLength(1);
    expect(
      functionToolCallsOf(assistantCallMessages[0]).map((c) => c.name)
    ).toEqual(["files__cat", "web_search"]);
  });

  it("does not merge tool-call requests separated by other messages", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          makeCall("call_1", "files__cat", "pod-x/01.md"),
          {
            role: "assistant",
            type: "text",
            content: { value: "Now the second one." },
          },
          makeCall("call_2", "files__cat", "pod-x/02.md"),
          makeResult("call_1", "files__cat", "doc one"),
          makeResult("call_2", "files__cat", "doc two"),
        ],
      },
    });

    // The two calls are not adjacent: each resolves to its own assistant
    // message, exactly as before the merge pass existed.
    const soloCalls = messages.filter(
      (m) => assistantToolCalls(m).length === 1
    );
    expect(soloCalls).toHaveLength(2);
    const multiCalls = messages.filter((m) => assistantToolCalls(m).length > 1);
    expect(multiCalls).toHaveLength(0);
  });
});
