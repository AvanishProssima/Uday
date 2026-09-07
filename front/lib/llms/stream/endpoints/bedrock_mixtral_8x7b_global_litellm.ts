import { WithDustMixtral8x7bConfig } from "@app/lib/llms/providers/bedrock/models/mixtral_8x7b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockMixtral8x7bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_mixtral_8x7b_global_litellm";

// Bedrock-hosted alternate for Mixtral 8x7B Instruct. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockMixtral8x7bGlobalLiteLLMStream extends WithDustMixtral8x7bConfig(
  BedrockMixtral8x7bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockMixtral8x7bGlobalLiteLLMStream);
