// @vitest-environment node

// DB-free wire-format pin for the LiteLLM family (same rationale as
// vitest.fireworks-client.config.mjs — pure payload-shape tests must not need
// the live test database).
//
// LiteLLM endpoints ride the shared openai-completions input converter with
// NO override (unlike Fireworks' mergeConsecutiveAssistantToolCalls), so one
// payload pin locks the converter contract for the whole family — nova-pro,
// claude-on-litellm, deepseek-v3 etc. all translate through the same
// conversationToOpenAICompletionsMessages. This is the test-lock behind the
// "byte-identical including litellm/Bedrock payloads" claim of the
// tool-result-images fix.
import { BedrockNovaProGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_pro_global_litellm";
import { describe, expect, it } from "vitest";

describe("LiteLLMStream (nova-pro) tool-result wire shape", () => {
  const endpoint = new BedrockNovaProGlobalLiteLLMStream({
    LITELLM_API_KEY: "test",
  });

  function buildPayload(
    parts: Array<
      { type: "text"; text: string } | { type: "image_url"; url: string }
    >
  ) {
    return endpoint.buildRequestPayload(
      {
        conversation: {
          system: [],
          messages: [
            {
              role: "assistant",
              type: "tool_call_request",
              content: {
                callId: "call_1",
                toolName: "files__cat",
                arguments: "{}",
              },
            },
            {
              role: "user",
              type: "tool_call_result",
              content: {
                callId: "call_1",
                toolName: "files__cat",
                parts,
                isError: false,
              },
            },
          ],
        },
      },
      BedrockNovaProGlobalLiteLLMStream.configSchema.parse({})
    );
  }

  it("pins the imageless tool-result payload byte-stable (text-only tool message, no follow-up user message)", () => {
    const payload = buildPayload([{ type: "text", text: "doc one" }]);

    expect(payload.messages).toEqual([
      {
        role: "assistant",
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: { name: "files__cat", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: "doc one" },
    ]);
  });

  it("carries tool-result images in a follow-up user message, never as URL text in the tool message", () => {
    const payload = buildPayload([
      { type: "image_url", url: "https://s3.example/presigned-1" },
    ]);

    expect(payload.messages).toContainEqual({
      role: "tool",
      tool_call_id: "call_1",
      content: "",
    });
    expect(
      payload.messages.some(
        (m) =>
          m.role === "tool" &&
          typeof m.content === "string" &&
          m.content.includes("s3.example")
      )
    ).toBe(false);
    expect(payload.messages).toContainEqual({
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
});
