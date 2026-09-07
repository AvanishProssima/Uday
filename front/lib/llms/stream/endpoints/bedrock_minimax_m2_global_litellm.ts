import { WithDustMinimaxM2Config } from "@app/lib/llms/providers/bedrock/models/minimax_m2";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockMinimaxM2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_minimax_m2_global_litellm";

// Bedrock-hosted alternate for MiniMax M2. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockMinimaxM2GlobalLiteLLMStream extends WithDustMinimaxM2Config(
  BedrockMinimaxM2GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockMinimaxM2GlobalLiteLLMStream);
