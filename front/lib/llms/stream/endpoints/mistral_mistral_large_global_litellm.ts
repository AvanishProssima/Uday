import { WithDustMistralLargeConfig } from "@app/lib/llms/providers/mistral/models/mistral_large";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { MistralMistralLargeGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_large_global_litellm";

// Bedrock-hosted alternate for Mistral Large. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustMistralMistralLargeGlobalLiteLLMStream extends WithDustMistralLargeConfig(
  MistralMistralLargeGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustMistralMistralLargeGlobalLiteLLMStream);
