import { WithUdayClaudeSonnetFourDotSixConfig } from "@app/lib/llms/providers/anthropic/models/claude_sonnet_four_dot_six";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_litellm";

// Bedrock-hosted alternate for Claude Sonnet 4.6. No `endpointFilter` —
// available to every workspace that can use the native endpoint; selection is
// by host preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayAnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream extends WithUdayClaudeSonnetFourDotSixConfig(
  AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream
);
