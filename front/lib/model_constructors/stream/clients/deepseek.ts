import {
  type DeepSeekInputConfig,
  deepseekConfigSchema,
} from "@app/lib/model_constructors/providers/deepseek/inputConfig";
import { WithOpenAICompletionsInputConverter } from "@app/lib/model_constructors/sdk/openai_completions/converters/input";
import { rawOutputToEvents } from "@app/lib/model_constructors/sdk/openai_completions/converters/output/utils";
import { StreamEndpoint } from "@app/lib/model_constructors/stream/endpoint";
import type { Credentials } from "@app/lib/model_constructors/types/credentials";
import { DEEPSEEK_HOST } from "@app/lib/model_constructors/types/hosts";
import type {
  Payload,
  SystemTextMessage,
} from "@app/lib/model_constructors/types/input/messages";
import type { Model } from "@app/lib/model_constructors/types/models";
import type { ModelResponseEvent } from "@app/lib/model_constructors/types/output/events";
import OpenAI from "openai";
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";

// DeepSeek exposes an OpenAI-compatible chat-completions API.
// https://api-docs.deepseek.com/
const DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1";

export abstract class DeepSeekStream extends WithOpenAICompletionsInputConverter(
  StreamEndpoint<
    ChatCompletionCreateParamsStreaming,
    ChatCompletionChunk,
    DeepSeekInputConfig
  >
) {
  static readonly host = DEEPSEEK_HOST;

  static readonly configSchema = deepseekConfigSchema;

  private readonly client: OpenAI;

  constructor({ DEEPSEEK_API_KEY }: Credentials) {
    super();
    this.client = new OpenAI({
      apiKey: DEEPSEEK_API_KEY,
      baseURL: DEEPSEEK_BASE_URL,
    });
  }

  // DeepSeek's API accepts the `system` role but rejects the OpenAI-style
  // `developer` role that the shared converter emits by default (matching the
  // legacy Fireworks client). Override the leaf converter so the system prompt
  // is sent as `system`.
  // https://api-docs.deepseek.com/
  override systemMessageToMessage = (
    message: SystemTextMessage
  ): ChatCompletionMessageParam => ({
    role: "system",
    content: message.content.value,
  });

  // DeepSeek's API accepts the bare model id (e.g. `deepseek-chat`); no prefix.
  modelToHostModel = (modelId: Model): string => modelId;

  // DeepSeek always streams, so opt into `stream`/`stream_options` here rather
  // than in `streamRaw`, keeping the request payload self-contained.
  override buildRequestPayload(
    payload: Payload,
    config: DeepSeekInputConfig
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
