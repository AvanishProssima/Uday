import { WithUdayMinimaxM2p5Config } from "@app/lib/llms/providers/bedrock/models/minimax_m2p5";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockMinimaxM2p5GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_minimax_m2p5_global_litellm";

// Bedrock-hosted alternate for MiniMax M2.5. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockMinimaxM2p5GlobalLiteLLMStream extends WithUdayMinimaxM2p5Config(
  BedrockMinimaxM2p5GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockMinimaxM2p5GlobalLiteLLMStream);
