import type { BaseToolCallResultMessage } from "@app/lib/model_constructors/types/input/messages";
import { assertNever } from "@app/types/shared/utils/assert_never";

// Wire-agnostic tool-result part extraction, shared by the openai-family
// converters (mistralai / openai_completions / openai_responses). Anthropic
// and Google GenAI materialize images inside their own content blocks and
// keep their own switches. The exhaustive switches here are the GEN6 guard:
// a new part type added to `ToolCallResultPart` fails at compile time in
// these helpers instead of being silently dropped on the wire.

// Text parts joined as the string content of the tool message. Image parts
// are excluded — they cannot ride the string-content tool message; the
// openai-family converters replay them via `toolResultImagesToUserMessage`
// as a follow-up user message (a URL flattened into the tool message hands
// the model characters, not pixels).
export function toolResultText(message: BaseToolCallResultMessage): string {
  const texts: string[] = [];
  for (const part of message.content.parts) {
    switch (part.type) {
      case "text":
        texts.push(part.text);
        break;
      case "image_url":
        break;
      default:
        assertNever(part);
    }
  }
  return texts.join("\n");
}

// Image parts of a tool result, in order.
export function toolResultImageUrls(
  message: BaseToolCallResultMessage
): string[] {
  const urls: string[] = [];
  for (const part of message.content.parts) {
    switch (part.type) {
      case "text":
        break;
      case "image_url":
        urls.push(part.url);
        break;
      default:
        assertNever(part);
    }
  }
  return urls;
}

// Caption heading the follow-up user message that carries a tool result's
// images. Model-visible contract — keep the wording identical across the
// openai-family converters by construction.
export function toolResultImagesCaption(
  toolName: string,
  imageCount: number
): string {
  return imageCount === 1
    ? `[Tool ${toolName} returned 1 image:]`
    : `[Tool ${toolName} returned ${imageCount} images:]`;
}
