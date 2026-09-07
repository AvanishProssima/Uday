import { WithDustQwen3CoderNextConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_coder_next";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockQwen3CoderNextGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_next_global_litellm";

// Bedrock-hosted alternate for Qwen3 Coder Next. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockQwen3CoderNextGlobalLiteLLMStream extends WithDustQwen3CoderNextConfig(
  BedrockQwen3CoderNextGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockQwen3CoderNextGlobalLiteLLMStream);
