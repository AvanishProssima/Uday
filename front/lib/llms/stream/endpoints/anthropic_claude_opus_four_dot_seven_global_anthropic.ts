import { WithUdayClaudeOpusFourDotSevenConfig } from "@app/lib/llms/providers/anthropic/models/claude_opus_four_dot_seven";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeOpusFourDotSevenGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_seven_global_anthropic";

export class UdayAnthropicClaudeOpusFourDotSevenGlobalAnthropicStream extends WithUdayClaudeOpusFourDotSevenConfig(
  AnthropicClaudeOpusFourDotSevenGlobalAnthropicStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeOpusFourDotSevenGlobalAnthropicStream
);
