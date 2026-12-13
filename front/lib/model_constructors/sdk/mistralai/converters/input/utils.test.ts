// @vitest-environment node

// DB-free wire-format tests for the Mistral input converters (same rationale
// as vitest.fireworks-client.config.mjs — the default vite globalSetup demands
// a live test database these pure payload tests must not need).
import {
  assistantReasoningMessageToMessage,
  assistantTextMessageToMessage,
  assistantToolCallRequestToMessage,
  conversationToMistralAIMessages,
  type MistralMessageConverters,
  sanitizeToolCallId,
  systemMessageToMessage,
  toolCallResultMessageToMessage,
  toolResultImagesToUserMessage,
  userImageMessageToMessage,
  userTextMessageToMessage,
} from "@app/lib/model_constructors/sdk/mistralai/converters/input/utils";
import type { BaseConversation } from "@app/lib/model_constructors/types/input/messages";
import { describe, expect, it } from "vitest";

const converters: MistralMessageConverters = {
  systemMessageToMessage,
  userTextMessageToMessage,
  userImageMessageToMessage,
  toolCallResultMessageToMessage,
  toolResultImagesToUserMessage,
  assistantTextMessageToMessage,
  assistantReasoningMessageToMessage,
  assistantToolCallRequestToMessage,
};

function conversationWith(
  messages: BaseConversation["messages"]
): BaseConversation {
  return { system: [], messages };
}

describe("mistral tool results carrying images", () => {
  const imageResult = {
    role: "user" as const,
    type: "tool_call_result" as const,
    content: {
      callId: "call_1",
      toolName: "files__cat",
      parts: [{ type: "image_url" as const, url: "https://s3.example/p-1" }],
      isError: false,
    },
  };

  it("keeps the tool message text-only", () => {
    expect(toolCallResultMessageToMessage(imageResult)).toEqual({
      role: "tool",
      content: "",
      toolCallId: sanitizeToolCallId("call_1"),
    });
  });

  it("emits the image as a follow-up user message, not URL text", () => {
    const messages = conversationToMistralAIMessages(
      conversationWith([imageResult]),
      converters
    );

    expect(messages).toContainEqual({
      role: "tool",
      content: "",
      toolCallId: sanitizeToolCallId("call_1"),
    });
    expect(messages).toContainEqual({
      role: "user",
      content: [
        { type: "text", text: "[Tool files__cat returned 1 image:]" },
        { type: "image_url", imageUrl: "https://s3.example/p-1" },
      ],
    });
  });

  it("adds no follow-up message for text-only tool results", () => {
    const messages = conversationToMistralAIMessages(
      conversationWith([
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
            parts: [{ type: "text", text: "doc one" }],
            isError: false,
          },
        },
      ]),
      converters
    );

    expect(messages.filter((m) => m.role === "user")).toHaveLength(0);
    expect(messages).toHaveLength(2);
  });
});
