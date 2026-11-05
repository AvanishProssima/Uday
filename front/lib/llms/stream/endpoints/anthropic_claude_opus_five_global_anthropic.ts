import { WithUdayClaudeOpusFiveConfig } from "@app/lib/llms/providers/anthropic/models/claude_opus_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeOpusFiveGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_five_global_anthropic";

export class UdayAnthropicClaudeOpusFiveGlobalAnthropicStream extends WithUdayClaudeOpusFiveConfig(
  AnthropicClaudeOpusFiveGlobalAnthropicStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayAnthropicClaudeOpusFiveGlobalAnthropicStream);
