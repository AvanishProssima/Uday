import { WithUdayQwen3CoderNextConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_coder_next";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockQwen3CoderNextGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_next_global_litellm";

// Bedrock-hosted alternate for Qwen3 Coder Next. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockQwen3CoderNextGlobalLiteLLMStream extends WithUdayQwen3CoderNextConfig(
  BedrockQwen3CoderNextGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockQwen3CoderNextGlobalLiteLLMStream);
