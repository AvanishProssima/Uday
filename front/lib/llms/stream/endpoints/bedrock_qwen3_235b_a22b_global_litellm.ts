import { WithUdayQwen3235bA22bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_235b_a22b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockQwen3235bA22bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_235b_a22b_global_litellm";

// Bedrock-hosted alternate for Qwen3 235B A22B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockQwen3235bA22bGlobalLiteLLMStream extends WithUdayQwen3235bA22bConfig(
  BedrockQwen3235bA22bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockQwen3235bA22bGlobalLiteLLMStream);
