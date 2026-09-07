import { WithDustMistralLarge2402Config } from "@app/lib/llms/providers/bedrock/models/mistral_large_2402";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockMistralLarge2402GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_mistral_large_2402_global_litellm";

// Bedrock-hosted alternate for Mistral Large 2 (2402). No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockMistralLarge2402GlobalLiteLLMStream extends WithDustMistralLarge2402Config(
  BedrockMistralLarge2402GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockMistralLarge2402GlobalLiteLLMStream);
