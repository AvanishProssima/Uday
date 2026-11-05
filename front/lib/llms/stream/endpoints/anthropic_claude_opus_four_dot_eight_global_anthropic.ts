import { WithUdayClaudeOpusFourDotEightConfig } from "@app/lib/llms/providers/anthropic/models/claude_opus_four_dot_eight";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeOpusFourDotEightGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_eight_global_anthropic";

export class UdayAnthropicClaudeOpusFourDotEightGlobalAnthropicStream extends WithUdayClaudeOpusFourDotEightConfig(
  AnthropicClaudeOpusFourDotEightGlobalAnthropicStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeOpusFourDotEightGlobalAnthropicStream
);
