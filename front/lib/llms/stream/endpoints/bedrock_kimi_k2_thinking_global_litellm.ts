import { WithUdayKimiK2ThinkingConfig } from "@app/lib/llms/providers/bedrock/models/kimi_k2_thinking";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockKimiK2ThinkingGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k2_thinking_global_litellm";

// Bedrock-hosted alternate for Kimi K2 Thinking. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockKimiK2ThinkingGlobalLiteLLMStream extends WithUdayKimiK2ThinkingConfig(
  BedrockKimiK2ThinkingGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockKimiK2ThinkingGlobalLiteLLMStream);
