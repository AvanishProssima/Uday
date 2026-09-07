import { WithDustQwen3Coder30bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_coder_30b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockQwen3Coder30bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_30b_global_litellm";

// Bedrock-hosted alternate for Qwen3 Coder 30B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockQwen3Coder30bGlobalLiteLLMStream extends WithDustQwen3Coder30bConfig(
  BedrockQwen3Coder30bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockQwen3Coder30bGlobalLiteLLMStream);
