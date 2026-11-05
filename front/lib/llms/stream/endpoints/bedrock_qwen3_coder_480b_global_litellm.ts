import { WithUdayQwen3Coder480bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_coder_480b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockQwen3Coder480bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_480b_global_litellm";

// Bedrock-hosted alternate for Qwen3 Coder 480B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockQwen3Coder480bGlobalLiteLLMStream extends WithUdayQwen3Coder480bConfig(
  BedrockQwen3Coder480bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockQwen3Coder480bGlobalLiteLLMStream);
