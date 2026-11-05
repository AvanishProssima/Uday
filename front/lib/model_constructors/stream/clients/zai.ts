import {
  type ZAIInputConfig,
  zaiConfigSchema,
} from "@app/lib/model_constructors/providers/zai/inputConfig";
import { WithOpenAICompletionsInputConverter } from "@app/lib/model_constructors/sdk/openai_completions/converters/input";
import { rawOutputToEvents } from "@app/lib/model_constructors/sdk/openai_completions/converters/output/utils";
import { StreamEndpoint } from "@app/lib/model_constructors/stream/endpoint";
import type { Credentials } from "@app/lib/model_constructors/types/credentials";
import { ZAI_HOST } from "@app/lib/model_constructors/types/hosts";
import type {
  Payload,
  SystemTextMessage,
} from "@app/lib/model_constructors/types/input/messages";
import type { Model } from "@app/lib/model_constructors/types/models";
import type { ModelResponseEvent } from "@app/lib/model_constructors/types/output/events";
import { ZAI_CODING_PLAN_BASE_URL } from "@app/types/provider_credential";
import OpenAI from "openai";
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";

// Z.ai (Zhipu) GLM coding plan: OpenAI-compatible chat-completions API.
// Coding-plan keys are only served by the coding endpoint (a PaaS key answers
// 1113 there) — the base URL is fixed, shared with the BYOK validator.
// https://docs.z.ai/devpack/quick-start
const ZAI_MODEL_TO_WIRE_MODEL: Partial<Record<Model, string>> = {
  "glm-5p3": "glm-5.3",
  "glm-5p3-flash": "glm-5.3-flash",
};

export abstract class ZAiStream extends WithOpenAICompletionsInputConverter(
  StreamEndpoint<
    ChatCompletionCreateParamsStreaming,
    ChatCompletionChunk,
    ZAIInputConfig
  >
) {
  static readonly host = ZAI_HOST;

  static readonly configSchema = zaiConfigSchema;

  private readonly client: OpenAI;

  constructor({ ZAI_API_KEY }: Credentials) {
    super();
    this.client = new OpenAI({
      apiKey: ZAI_API_KEY,
      baseURL: ZAI_CODING_PLAN_BASE_URL,
    });
  }

  // Z.ai's API accepts the `system` role but not the OpenAI-style
  // `developer` role that the shared converter emits by default (same as the
  // DeepSeek and Fireworks clients).
  override systemMessageToMessage = (
    message: SystemTextMessage
  ): ChatCompletionMessageParam => ({
    role: "system",
    content: message.content.value,
  });

  // Dust model ids encode dots as `p` (glm-5p3); the wire ids carry the dot.
  modelToHostModel = (modelId: Model): string => {
    const wire = ZAI_MODEL_TO_WIRE_MODEL[modelId];
    if (!wire) {
      throw new Error(`Unknown Z.ai model id: ${modelId}`);
    }
    return wire;
  };

  // Z.ai always streams, so opt into `stream`/`stream_options` here rather
  // than in `streamRaw`, keeping the request payload self-contained. The
  // output cap rides `max_tokens` (Z.ai ignores `max_completion_tokens`).
  override buildRequestPayload(
    payload: Payload,
    config: ZAIInputConfig
  ): ChatCompletionCreateParamsStreaming {
    return {
      ...super.buildRequestPayload(payload, config),
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: this.constructor.maxOutputTokens,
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
