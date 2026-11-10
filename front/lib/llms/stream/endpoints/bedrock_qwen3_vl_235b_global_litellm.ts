import { WithUdayQwen3Vl235bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_vl_235b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockQwen3Vl235bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_vl_235b_global_litellm";

// Bedrock-hosted alternate for Qwen3 VL 235B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockQwen3Vl235bGlobalLiteLLMStream extends WithUdayQwen3Vl235bConfig(
  BedrockQwen3Vl235bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockQwen3Vl235bGlobalLiteLLMStream);
