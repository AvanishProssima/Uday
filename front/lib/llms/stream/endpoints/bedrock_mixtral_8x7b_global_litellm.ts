import { WithUdayMixtral8x7bConfig } from "@app/lib/llms/providers/bedrock/models/mixtral_8x7b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockMixtral8x7bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_mixtral_8x7b_global_litellm";

// Bedrock-hosted alternate for Mixtral 8x7B Instruct. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockMixtral8x7bGlobalLiteLLMStream extends WithUdayMixtral8x7bConfig(
  BedrockMixtral8x7bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockMixtral8x7bGlobalLiteLLMStream);
