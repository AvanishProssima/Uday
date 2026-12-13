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

// Tool results may carry image parts (files__cat vision blocks). The
// chat-completions `tool` role carries string content only, so an image part
// must never be flattened into it (the model would receive the presigned URL
// as text — characters, not pixels). They ride a follow-up user message in
// the same shape as user-attached images, which every Fireworks VLM reads.
describe("tool results carrying images", () => {
  function makeImageResult(
    callId: string,
    toolName: string,
    parts: Array<
      { type: "text"; text: string } | { type: "image_url"; url: string }
    >
  ) {
    return {
      role: "user" as const,
      type: "tool_call_result" as const,
      content: { callId, toolName, parts, isError: false },
    };
  }

  it("moves an image-only tool result into a follow-up user message", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          makeCall("call_1", "files__cat", "pod-x/pages/page-1.png"),
          makeImageResult("call_1", "files__cat", [
            { type: "image_url", url: "https://s3.example/presigned-1" },
          ]),
        ],
      },
    });

    // No presigned URL leaks into the tool message as text. (Fireworks adds
    // `name` to tool results so its models resolve parallel batches.)
    expect(messages).toContainEqual({
      role: "tool",
      name: "files__cat",
      tool_call_id: "call_1",
      content: "",
    });
    expect(
      messages.some(
        (m) =>
          m.role === "tool" &&
          typeof m.content === "string" &&
          m.content.includes("s3.example")
      )
    ).toBe(false);

    // The image rides a follow-up user message in the proven user-image shape.
    expect(messages).toContainEqual({
      role: "user",
      content: [
        { type: "text", text: "[Tool files__cat returned 1 image:]" },
        {
          type: "image_url",
          image_url: { url: "https://s3.example/presigned-1", detail: "auto" },
        },
      ],
    });
  });

  it("keeps text in the tool message and images in the follow-up", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          makeCall("call_1", "files__cat", "pod-x/notes.md"),
          makeImageResult("call_1", "files__cat", [
            { type: "text", text: "page rendered" },
            { type: "image_url", url: "https://s3.example/presigned-2" },
          ]),
        ],
      },
    });

    expect(messages).toContainEqual({
      role: "tool",
      name: "files__cat",
      tool_call_id: "call_1",
      content: "page rendered",
    });
    expect(messages).toContainEqual({
      role: "user",
      content: [
        { type: "text", text: "[Tool files__cat returned 1 image:]" },
        {
          type: "image_url",
          image_url: { url: "https://s3.example/presigned-2", detail: "auto" },
        },
      ],
    });
  });

  it("carries multiple images in a single follow-up user message", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          makeCall("call_1", "files__cat", "pod-x/pages/page-1.png"),
          makeImageResult("call_1", "files__cat", [
            { type: "image_url", url: "https://s3.example/presigned-1" },
            { type: "image_url", url: "https://s3.example/presigned-2" },
          ]),
        ],
      },
    });

    const followUps = messages.filter(
      (m) =>
        m.role === "user" &&
        Array.isArray(m.content) &&
        m.content.some(
          (p) => p.type === "text" && p.text.includes("returned 2 images")
        )
    );
    expect(followUps).toHaveLength(1);
    const imageParts = (
      followUps[0].content as Array<{
        type: string;
        image_url?: { url: string };
      }>
    ).filter((p) => p.type === "image_url");
    expect(imageParts.map((p) => p.image_url?.url)).toEqual([
      "https://s3.example/presigned-1",
      "https://s3.example/presigned-2",
    ]);
  });

  it("adds no follow-up message for text-only tool results", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          makeCall("call_1", "files__cat", "pod-x/01.md"),
          makeResult("call_1", "files__cat", "doc one"),
        ],
      },
    });

    expect(messages.filter((m) => m.role === "user")).toHaveLength(0);
    expect(messages).toHaveLength(2);
  });

  it("keeps the Kimi merge intact when image results follow parallel calls", () => {
    const messages = build({
      conversation: {
        system: [],
        messages: [
          makeCall("call_1", "files__cat", "pod-x/pages/page-1.png"),
          makeCall("call_2", "files__cat", "pod-x/pages/page-2.png"),
          makeImageResult("call_1", "files__cat", [
            { type: "image_url", url: "https://s3.example/presigned-1" },
          ]),
          makeImageResult("call_2", "files__cat", [
            { type: "image_url", url: "https://s3.example/presigned-2" },
          ]),
        ],
      },
    });

    // The parallel calls still merge into one assistant message (#539).
    const soloCalls = messages.filter(
      (m) => assistantToolCalls(m).length === 1
    );
    expect(soloCalls).toHaveLength(0);
    const assistantCallMessages = messages.filter(
      (m) => assistantToolCalls(m).length > 0
    );
    expect(assistantCallMessages).toHaveLength(1);
    // Both tool messages stay text-only, and each gets its own follow-up.
    expect(messages.filter((m) => m.role === "tool")).toHaveLength(2);
    expect(
      messages.filter(
        (m) =>
          m.role === "user" &&
          Array.isArray(m.content) &&
          m.content.some(
            (p) => p.type === "text" && (p.text as string).includes("[Tool")
          )
      )
    ).toHaveLength(2);
  });
});
