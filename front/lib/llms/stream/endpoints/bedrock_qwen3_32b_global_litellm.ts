import { WithUdayQwen332bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_32b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockQwen332bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_32b_global_litellm";

// Bedrock-hosted alternate for Qwen3 32B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockQwen332bGlobalLiteLLMStream extends WithUdayQwen332bConfig(
  BedrockQwen332bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockQwen332bGlobalLiteLLMStream);
