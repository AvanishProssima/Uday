import { WithDustMistralSmallConfig } from "@app/lib/llms/providers/mistral/models/mistral_small";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { MistralMistralSmallGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_small_global_litellm";

// Bedrock-hosted alternate for Mistral Small. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustMistralMistralSmallGlobalLiteLLMStream extends WithDustMistralSmallConfig(
  MistralMistralSmallGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustMistralMistralSmallGlobalLiteLLMStream);
