import { WithUdayQwen3Coder30bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_coder_30b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockQwen3Coder30bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_30b_global_litellm";

// Bedrock-hosted alternate for Qwen3 Coder 30B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockQwen3Coder30bGlobalLiteLLMStream extends WithUdayQwen3Coder30bConfig(
  BedrockQwen3Coder30bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockQwen3Coder30bGlobalLiteLLMStream);
