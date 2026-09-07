import { WithDustQwen3Vl235bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_vl_235b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockQwen3Vl235bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_vl_235b_global_litellm";

// Bedrock-hosted alternate for Qwen3 VL 235B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockQwen3Vl235bGlobalLiteLLMStream extends WithDustQwen3Vl235bConfig(
  BedrockQwen3Vl235bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockQwen3Vl235bGlobalLiteLLMStream);
