import { WithUdayClaudeSonnetFiveConfig } from "@app/lib/llms/providers/anthropic/models/claude_sonnet_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeSonnetFiveGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_five_global_anthropic";

export class UdayAnthropicClaudeSonnetFiveGlobalAnthropicStream extends WithUdayClaudeSonnetFiveConfig(
  AnthropicClaudeSonnetFiveGlobalAnthropicStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayAnthropicClaudeSonnetFiveGlobalAnthropicStream);
