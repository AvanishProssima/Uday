import { WithUdayClaudeSonnetFourDotSixConfig } from "@app/lib/llms/providers/anthropic/models/claude_sonnet_four_dot_six";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeSonnetFourDotSixGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_anthropic";

export class UdayAnthropicClaudeSonnetFourDotSixGlobalAnthropicStream extends WithUdayClaudeSonnetFourDotSixConfig(
  AnthropicClaudeSonnetFourDotSixGlobalAnthropicStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeSonnetFourDotSixGlobalAnthropicStream
);
