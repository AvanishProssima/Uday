import config from "@app/lib/api/config";
import { WithOpenAICompletionsInputConverter } from "@app/lib/model_constructors/sdk/openai_completions/converters/input";
import { rawOutputToEvents } from "@app/lib/model_constructors/sdk/openai_completions/converters/output/utils";
import { StreamEndpoint } from "@app/lib/model_constructors/stream/endpoint";
import type { Credentials } from "@app/lib/model_constructors/types/credentials";
import { LITELLM_HOST } from "@app/lib/model_constructors/types/hosts";
import type { InputConfig } from "@app/lib/model_constructors/types/input/configuration";
import { inputConfigSchema } from "@app/lib/model_constructors/types/input/configuration";
import type { Payload } from "@app/lib/model_constructors/types/input/messages";
import type { Model } from "@app/lib/model_constructors/types/models";
import type { ModelResponseEvent } from "@app/lib/model_constructors/types/output/events";
import OpenAI from "openai";
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsStreaming,
} from "openai/resources/chat/completions";
import type { z } from "zod";

// LiteLLM is a self-hosted proxy sidecar that fronts Amazon Bedrock behind an
// OpenAI-compatible /v1/chat/completions API. Uday reuses the shared
// OpenAI-completions input converter unchanged: LiteLLM accepts the standard
// OpenAI request shape (messages, tools, tool_choice, reasoning_effort,
// response_format) and translates it to each Bedrock family's InvokeModel /
// Converse body. Bedrock is an alternate *host* for existing labs
// (Anthropic / Mistral / DeepSeek), not a lab of its own — `lab` is set per
// endpoint class, the same way Fireworks hosts DeepSeek-lab models.
//
// Auth is a single proxy master key (not per-workspace), injected from env.
// Bedrock's own AWS credentials live on the proxy, not in Uday.
//
// The client is widened to the base `InputConfig` (like `xai.ts`); each
// concrete endpoint class composes a per-model config mixin on top that
// narrows `configSchema` to that model's capabilities (matching how the
// deepseek/fireworks clients are specialized by their per-provider schema).
export abstract class LiteLLMStream extends WithOpenAICompletionsInputConverter(
  StreamEndpoint<
    ChatCompletionCreateParamsStreaming,
    ChatCompletionChunk,
    InputConfig
  >
) {
  static readonly host = LITELLM_HOST;

  // Base schema; each endpoint class overrides this via its per-model mixin.
  static readonly configSchema: z.ZodType<InputConfig> = inputConfigSchema;

  private readonly client: OpenAI;

  constructor({ LITELLM_API_KEY }: Credentials) {
    super();
    this.client = new OpenAI({
      apiKey: LITELLM_API_KEY,
      // Resolved lazily so the module is importable in tests without the proxy
      // running; the getter falls back to the in-cluster sidecar hostname.
      baseURL: config.getLiteLLMBaseUrl(),
    });
  }

  // The LiteLLM proxy alias (`model_name` in config.yaml) matches the Uday model
  // id exactly, so the identity mapping is the default. Endpoints may override
  // this if a given Bedrock profile needs a different alias.
  modelToHostModel = (modelId: Model): string => modelId;

  // LiteLLM always streams, so opt into `stream`/`stream_options` here rather
  // than in `streamRaw`, keeping the request payload self-contained. Matches the
  // deepseek/fireworks clients.
  override buildRequestPayload(
    payload: Payload,
    config: InputConfig
  ): ChatCompletionCreateParamsStreaming {
    const request = super.buildRequestPayload(payload, config);
    // Bedrock has no `none` reasoning effort: Converse refuses it for
    // Harmony-format models (gpt-oss: "Harmony does not support
    // reasoning_effort='none'", live 2026-12-04) and it carries no meaning for
    // the others. Reasoning `none` on this host means "no effort requested",
    // so the parameter is omitted and Bedrock applies its own default.
    const { reasoning_effort, ...withoutReasoningEffort } = request;

    return {
      ...(reasoning_effort === "none" ? withoutReasoningEffort : request),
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
