import {
  type FireworksInputConfig,
  fireworksConfigSchema,
} from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { WithOpenAICompletionsInputConverter } from "@app/lib/model_constructors/sdk/openai_completions/converters/input";
import { toolCallResultMessageToMessage } from "@app/lib/model_constructors/sdk/openai_completions/converters/input/utils";
import { rawOutputToEvents } from "@app/lib/model_constructors/sdk/openai_completions/converters/output/utils";
import { StreamEndpoint } from "@app/lib/model_constructors/stream/endpoint";
import type { Credentials } from "@app/lib/model_constructors/types/credentials";
import { FIREWORKS_HOST } from "@app/lib/model_constructors/types/hosts";
import type {
  BaseConversation,
  BaseToolCallResultMessage,
  Payload,
} from "@app/lib/model_constructors/types/input/messages";
import type { Model } from "@app/lib/model_constructors/types/models";
import type { ModelResponseEvent } from "@app/lib/model_constructors/types/output/events";
import OpenAI from "openai";
import type {
  ChatCompletionAssistantMessageParam,
  ChatCompletionChunk,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
  ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions";

const FIREWORKS_BASE_URL = "https://api.fireworks.ai/inference/v1";

// Fireworks model ids are stored bare (e.g. `glm-5p3`) but legacy `ModelIdType`
// and the Fireworks API both use the full account-scoped path.
export const FIREWORKS_MODEL_PREFIX = "accounts/fireworks/models/";

type FireworksToolMessageParam = ChatCompletionToolMessageParam & {
  name: string;
};

function toolCallResultMessageToFireworksMessage(
  message: BaseToolCallResultMessage
): FireworksToolMessageParam {
  return {
    ...toolCallResultMessageToMessage(message),
    // Preserve the name for Fireworks models that require it to resolve parallel results.
    name: message.content.toolName,
  };
}

/**
 * Fireworks' Kimi K3 family resolves each `tool` result against the assistant
 * tool_calls that precede it by explicit name (ambiguous for same-tool
 * batches) or by order — and the order matcher only works against the
 * canonical OpenAI shape of ONE assistant message carrying every call. The
 * converter emits N consecutive single-call assistant messages instead, so
 * grouped results 400 with "Kimi K3 tool messages need a resolvable tool
 * name" (live-verified 2026-12-07 against api.fireworks.ai). Merge runs of
 * consecutive pure-tool-call assistant messages into the canonical shape;
 * everything else (text, reasoning, single calls) passes through untouched.
 */
function mergeConsecutiveAssistantToolCalls(
  messages: ChatCompletionMessageParam[]
): ChatCompletionMessageParam[] {
  const out: ChatCompletionMessageParam[] = [];
  let pending: ChatCompletionAssistantMessageParam[] = [];
  const flush = () => {
    if (pending.length === 0) {
      return;
    }
    if (pending.length === 1) {
      out.push(pending[0]);
    } else {
      out.push({
        role: "assistant",
        content: null,
        tool_calls: pending.flatMap((m) => m.tool_calls ?? []),
      });
    }
    pending = [];
  };
  for (const m of messages) {
    if (
      m.role === "assistant" &&
      Array.isArray(m.tool_calls) &&
      m.tool_calls.length === 1 &&
      (m.content ?? null) === null
    ) {
      pending.push(m);
    } else {
      flush();
      out.push(m);
    }
  }
  flush();
  return out;
}

export abstract class FireworksStream extends WithOpenAICompletionsInputConverter(
  StreamEndpoint<
    ChatCompletionCreateParamsStreaming,
    ChatCompletionChunk,
    FireworksInputConfig
  >
) {
  static readonly host = FIREWORKS_HOST;

  static readonly configSchema = fireworksConfigSchema;

  private readonly client: OpenAI;

  constructor({ FIREWORKS_API_KEY }: Credentials) {
    super();
    this.client = new OpenAI({
      apiKey: FIREWORKS_API_KEY,
      baseURL: FIREWORKS_BASE_URL,
    });
  }

  override toolCallResultMessageToMessage =
    toolCallResultMessageToFireworksMessage;

  // See `mergeConsecutiveAssistantToolCalls`: the Kimi family only resolves
  // grouped tool results in the canonical one-assistant-message shape.
  override conversationToMessages(
    conversation: BaseConversation
  ): ChatCompletionMessageParam[] {
    return mergeConsecutiveAssistantToolCalls(
      super.conversationToMessages(conversation)
    );
  }

  // Model ids are stored bare (e.g. `glm-5p3`); Fireworks' API expects the full
  // account-scoped model path.
  modelToHostModel = (modelId: Model): string =>
    `${FIREWORKS_MODEL_PREFIX}${modelId}`;

  // Fireworks always streams, so opt into `stream`/`stream_options` here rather
  // than in `streamRaw`, keeping the request payload self-contained.
  override buildRequestPayload(
    payload: Payload,
    config: FireworksInputConfig
  ): ChatCompletionCreateParamsStreaming {
    return {
      ...super.buildRequestPayload(payload, config),
      stream: true,
      stream_options: { include_usage: true },
    };
  }

  async *streamRaw(
    input: ChatCompletionCreateParamsStreaming
  ): AsyncGenerator<ChatCompletionChunk> {
    const stream = await this.client.chat.completions.create(input);

    for await (const event of stream) {
      yield event;
    }
  }

  async *rawStreamOutputToEvents(
    stream: AsyncGenerator<ChatCompletionChunk>
  ): AsyncGenerator<ModelResponseEvent> {
    yield* rawOutputToEvents(stream, this.metadata());
  }
}
