import { WithUdayGemma34bConfig } from "@app/lib/llms/providers/bedrock/models/gemma_3_4b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockGemma34bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gemma_3_4b_global_litellm";

// Bedrock-hosted alternate for Gemma 3 4B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockGemma34bGlobalLiteLLMStream extends WithUdayGemma34bConfig(
  BedrockGemma34bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockGemma34bGlobalLiteLLMStream);
