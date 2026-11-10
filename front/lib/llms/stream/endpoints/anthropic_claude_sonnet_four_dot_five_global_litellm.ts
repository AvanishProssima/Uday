import { WithUdayClaudeSonnetFourDotFiveConfig } from "@app/lib/llms/providers/anthropic/models/claude_sonnet_four_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_five_global_litellm";

// Bedrock-hosted alternate for Claude Sonnet 4.5 (au. inference profile).
export class UdayAnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream extends WithUdayClaudeSonnetFourDotFiveConfig(
  AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream
);
