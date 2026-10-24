import { WithUdayClaudeHaikuFourDotFive } from "@app/lib/llms/providers/anthropic/models/claude_haiku_four_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_haiku_four_dot_five_global_anthropic";

export class UdayAnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream extends WithUdayClaudeHaikuFourDotFive(
  AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream
);
