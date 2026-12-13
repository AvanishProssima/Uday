import type {
  OutputFormat,
  ToolChoiceInput,
  ToolSpecification,
} from "@app/lib/model_constructors/types/input/configuration";
import type {
  BaseAssistantMessage,
  BaseAssistantReasoningMessage,
  BaseAssistantTextMessage,
  BaseAssistantToolCallRequestMessage,
  BaseConversation,
  BaseToolCallResultMessage,
  BaseUserImageMessage,
  BaseUserMessage,
  BaseUserTextMessage,
  SystemTextMessage,
} from "@app/lib/model_constructors/types/input/messages";
import {
  toolResultImagesCaption,
  toolResultImageUrls,
  toolResultText,
} from "@app/lib/model_constructors/types/input/tool_result_parts";
import { assertNever } from "@app/types/shared/utils/assert_never";
import type {
  ChatCompletionStreamRequest,
  ResponseFormat,
  Tool,
  ToolChoice,
} from "@mistralai/mistralai/models/components";

type MistralMessage = ChatCompletionStreamRequest["messages"][number];

const TOOL_CALL_ID_LENGTH = 9;

// Mistral requires tool-call ids to be exactly 9 alphanumeric chars, but ids can
// originate from other providers. Normalize to that shape deterministically.
export function sanitizeToolCallId(id: string): string {
  let s = id.replace(/[^a-zA-Z0-9]/g, "0");
  if (s.length > TOOL_CALL_ID_LENGTH) {
    s = s.slice(0, TOOL_CALL_ID_LENGTH);
  }
  if (s.length < TOOL_CALL_ID_LENGTH) {
    s = s.padStart(TOOL_CALL_ID_LENGTH, "0");
  }
  return s;
}

// This SDK client is shared across hosts and labs. The goal is to let a
// specific endpoint override one small conversion step (e.g. how a user text
// message becomes a Mistral message) without reimplementing the whole
// `buildRequestPayload`.
//
// To make that possible, conversions are split into two kinds:
//
//   - "leaf" converters (this interface): the smallest units, each turning one
//     Base* message into one Mistral message. E.g. `userTextMessageToMessage`,
//     `userImageMessageToMessage`. These are the override points.
//
//   - "composite" converters (defined below): higher-level converters that
//     assemble messages by delegating to leaves rather than doing the leaf work
//     themselves. E.g. `userMessageToMessages` switches on message type and calls
//     `userTextMessageToMessage` / `userImageMessageToMessage`.
//
// The link between them is that composites receive an object satisfying this
// interface (`this` on the endpoint class — see `WithMistralAIInputConverter`)
// and route every child call through it. So overriding a single leaf field on an
// endpoint changes how every composite depending on it behaves — no need to
// touch the composites or `buildRequestPayload`.
//
// This composes both ways: a composite is itself an override point. An endpoint
// can override a composite method and still reach its children through
// `this.<child>` (e.g. a custom `userMessageToMessages` that calls
// `this.userTextMessageToMessage`), so it picks up any leaf overrides too and
// only the reassembly logic changes.
//
// "leaf" / "composite" naming lives only in comments; it's just a mental model
// for how the pieces compose.
export interface MistralMessageConverters {
  systemMessageToMessage(message: SystemTextMessage): MistralMessage;
  userTextMessageToMessage(message: BaseUserTextMessage): MistralMessage;
  userImageMessageToMessage(message: BaseUserImageMessage): MistralMessage;
  toolCallResultMessageToMessage(
    message: BaseToolCallResultMessage
  ): MistralMessage;
  // Replays image parts of a tool result as a follow-up user message. The
  // Mistral `tool` role carries string content only, so images cannot ride the
  // tool message itself — and flattening a URL into it does not give the model
  // pixels (it sees characters).
  toolResultImagesToUserMessage(
    toolName: string,
    imageUrls: string[]
  ): MistralMessage;
  assistantTextMessageToMessage(
    message: BaseAssistantTextMessage
  ): MistralMessage;
  assistantReasoningMessageToMessage(
    message: BaseAssistantReasoningMessage
  ): MistralMessage;
  assistantToolCallRequestToMessage(
    message: BaseAssistantToolCallRequestMessage
  ): MistralMessage;
}

// -- Leaf converters: one Mistral message per conversation message --

export function systemMessageToMessage(
  message: SystemTextMessage
): MistralMessage {
  return { role: "system", content: message.content.value };
}

export function userTextMessageToMessage(
  message: BaseUserTextMessage
): MistralMessage {
  return {
    role: "user",
    content: [{ type: "text", text: message.content.value }],
  };
}

export function userImageMessageToMessage(
  message: BaseUserImageMessage
): MistralMessage {
  return {
    role: "user",
    content: [{ type: "image_url", imageUrl: message.content.url }],
  };
}

export function toolCallResultMessageToMessage(
  message: BaseToolCallResultMessage
): MistralMessage {
  // Text parts only. Image parts are replayed by `toolResultImagesToUserMessage`
  // as a follow-up user message: the `tool` role carries string content only,
  // and the previous behavior (returning the image URL as the string) handed
  // the model a URL in characters instead of the image itself.
  return {
    role: "tool",
    content: toolResultText(message),
    toolCallId: sanitizeToolCallId(message.content.callId),
  };
}

export function toolResultImagesToUserMessage(
  toolName: string,
  imageUrls: string[]
): MistralMessage {
  return {
    role: "user",
    content: [
      {
        type: "text",
        text: toolResultImagesCaption(toolName, imageUrls.length),
      },
      ...imageUrls.map((url) => ({
        type: "image_url" as const,
        imageUrl: url,
      })),
    ],
  };
}

export function assistantTextMessageToMessage(
  message: BaseAssistantTextMessage
): MistralMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text: message.content.value }],
  };
}

export function assistantReasoningMessageToMessage(
  message: BaseAssistantReasoningMessage
): MistralMessage {
  return {
    role: "assistant",
    content: [
      {
        type: "thinking",
        thinking: [{ type: "text", text: message.content.value }],
      },
    ],
  };
}

export function assistantToolCallRequestToMessage(
  message: BaseAssistantToolCallRequestMessage
): MistralMessage {
  return {
    role: "assistant",
    toolCalls: [
      {
        id: sanitizeToolCallId(message.content.callId),
        function: {
          name: message.content.toolName,
          arguments: message.content.arguments,
        },
      },
    ],
  };
}

// -- Composite message converter --

function userMessageToMessages(
  message: BaseUserMessage,
  converters: MistralMessageConverters
): MistralMessage[] {
  switch (message.type) {
    case "text":
      return [converters.userTextMessageToMessage(message)];
    case "image_url":
      return [converters.userImageMessageToMessage(message)];
    case "tool_call_result": {
      const messages: MistralMessage[] = [
        converters.toolCallResultMessageToMessage(message),
      ];
      const imageUrls = toolResultImageUrls(message);
      if (imageUrls.length > 0) {
        messages.push(
          converters.toolResultImagesToUserMessage(
            message.content.toolName,
            imageUrls
          )
        );
      }
      return messages;
    }
    default:
      assertNever(message);
  }
}

function assistantMessageToMessage(
  message: BaseAssistantMessage,
  converters: MistralMessageConverters
): MistralMessage | null {
  switch (message.type) {
    case "text":
      return converters.assistantTextMessageToMessage(message);
    case "reasoning":
      return converters.assistantReasoningMessageToMessage(message);
    case "tool_call_request":
      return converters.assistantToolCallRequestToMessage(message);
    case "provider_passthrough":
      // Opaque block owned by another provider. Dropped at the loop, not sent.
      return null;
    default:
      assertNever(message);
  }
}

export function conversationToMistralAIMessages(
  conversation: BaseConversation,
  converters: MistralMessageConverters
): MistralMessage[] {
  const system = conversation.system.map((message) =>
    converters.systemMessageToMessage(message)
  );
  const messages = conversation.messages.flatMap((message) => {
    switch (message.role) {
      case "user":
        return userMessageToMessages(message, converters);
      case "assistant": {
        const converted = assistantMessageToMessage(message, converters);
        return converted ? [converted] : [];
      }
      default:
        assertNever(message);
    }
  });
  return [...system, ...messages];
}

// -- Config converters (pure) --

export function toTool(tool: ToolSpecification): Tool {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
      strict: false,
    },
  };
}

export function forceToolNameToToolChoice(
  tools: ToolSpecification[],
  { forceTool, disableToolUse }: ToolChoiceInput
): ToolChoice | "auto" | "none" {
  if (forceTool && tools.some((tool) => tool.name === forceTool)) {
    return { type: "function", function: { name: forceTool } };
  }

  if (disableToolUse) {
    return "none";
  }

  return "auto";
}

export function outputFormatToResponseFormat(
  outputFormat: OutputFormat
): ResponseFormat {
  return {
    type: "json_schema",
    jsonSchema: {
      name: outputFormat.json_schema.name,
      description: outputFormat.json_schema.description,
      schemaDefinition: outputFormat.json_schema.schema,
      strict: outputFormat.json_schema.strict ?? undefined,
    },
  };
}
