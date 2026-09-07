import { WithDustQwen332bConfig } from "@app/lib/llms/providers/bedrock/models/qwen3_32b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockQwen332bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_32b_global_litellm";

// Bedrock-hosted alternate for Qwen3 32B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockQwen332bGlobalLiteLLMStream extends WithDustQwen332bConfig(
  BedrockQwen332bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockQwen332bGlobalLiteLLMStream);
