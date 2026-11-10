import { WithUdayGemma327bConfig } from "@app/lib/llms/providers/bedrock/models/gemma_3_27b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockGemma327bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gemma_3_27b_global_litellm";

// Bedrock-hosted alternate for Gemma 3 27B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockGemma327bGlobalLiteLLMStream extends WithUdayGemma327bConfig(
  BedrockGemma327bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockGemma327bGlobalLiteLLMStream);
