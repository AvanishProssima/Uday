// @vitest-environment node

import { ZAiGlmFiveDotThreeGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_z_ai";
import { describe, expect, it } from "vitest";

describe("ZAiStream", () => {
  it("sends the max_tokens output cap on the wire (Z.ai ignores max_completion_tokens)", () => {
    const endpoint = new ZAiGlmFiveDotThreeGlobalZaiStream({
      ZAI_API_KEY: "test",
    });

    const payload = endpoint.buildRequestPayload(
      {
        conversation: {
          system: [],
          messages: [
            {
              role: "user",
              type: "text",
              content: { value: "ping" },
            },
          ],
        },
      },
      ZAiGlmFiveDotThreeGlobalZaiStream.configSchema.parse({})
    );

    expect(payload.max_tokens).toBe(131_072);
    expect(payload.stream).toBe(true);
    expect(payload.stream_options).toEqual({ include_usage: true });
    expect(payload.model).toBe("glm-5.3");
  });

  // Z.ai rides the shared openai-completions base: tool results carrying image
  // parts (files__cat vision blocks) must reach the model as images in a
  // follow-up user message, never as URL text inside the string-content tool
  // message.
  it("moves tool-result images into a follow-up user message", () => {
    const endpoint = new ZAiGlmFiveDotThreeGlobalZaiStream({
      ZAI_API_KEY: "test",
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
                toolName: "files__cat",
                arguments: JSON.stringify({ path: "pod-x/pages/page-1.png" }),
              },
            },
            {
              role: "user",
              type: "tool_call_result",
              content: {
                callId: "call_1",
                toolName: "files__cat",
                parts: [
                  { type: "image_url", url: "https://s3.example/presigned-1" },
                ],
                isError: false,
              },
            },
          ],
        },
      },
      ZAiGlmFiveDotThreeGlobalZaiStream.configSchema.parse({})
    );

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
