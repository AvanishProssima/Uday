import { WithDustQwen3Next80bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_next_80b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockQwen3Next80bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_next_80b_global_litellm";

// Bedrock-hosted alternate for Qwen3 Next 80B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockQwen3Next80bGlobalLiteLLMStream extends WithDustQwen3Next80bConfig(
  BedrockQwen3Next80bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockQwen3Next80bGlobalLiteLLMStream);
