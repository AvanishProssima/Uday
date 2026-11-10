import { WithUdayMinimaxM2p1Config } from "@app/lib/llms/providers/bedrock/models/minimax_m2p1";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockMinimaxM2p1GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_minimax_m2p1_global_litellm";

// Bedrock-hosted alternate for MiniMax M2.1. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockMinimaxM2p1GlobalLiteLLMStream extends WithUdayMinimaxM2p1Config(
  BedrockMinimaxM2p1GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockMinimaxM2p1GlobalLiteLLMStream);
