import { WithUdayClaudeOpusFourDotSixConfig } from "@app/lib/llms/providers/anthropic/models/claude_opus_four_dot_six";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeOpusFourDotSixGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_six_global_anthropic";

export class UdayAnthropicClaudeOpusFourDotSixGlobalAnthropicStream extends WithUdayClaudeOpusFourDotSixConfig(
  AnthropicClaudeOpusFourDotSixGlobalAnthropicStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeOpusFourDotSixGlobalAnthropicStream
);
