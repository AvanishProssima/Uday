import { WithDustMinimaxM2p1Config } from "@app/lib/llms/providers/bedrock/models/minimax_m2p1";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockMinimaxM2p1GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_minimax_m2p1_global_litellm";

// Bedrock-hosted alternate for MiniMax M2.1. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockMinimaxM2p1GlobalLiteLLMStream extends WithDustMinimaxM2p1Config(
  BedrockMinimaxM2p1GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockMinimaxM2p1GlobalLiteLLMStream);
