import { WithDustGemma312bConfig } from "@app/lib/llms/providers/bedrock/models/gemma_3_12b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockGemma312bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gemma_3_12b_global_litellm";

// Bedrock-hosted alternate for Gemma 3 12B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockGemma312bGlobalLiteLLMStream extends WithDustGemma312bConfig(
  BedrockGemma312bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockGemma312bGlobalLiteLLMStream);
