import { WithUdayClaudeSonnetFiveConfig } from "@app/lib/llms/providers/anthropic/models/claude_sonnet_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeSonnetFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_five_global_litellm";

// Bedrock-hosted alternate for Claude Sonnet 5. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayAnthropicClaudeSonnetFiveGlobalLiteLLMStream extends WithUdayClaudeSonnetFiveConfig(
  AnthropicClaudeSonnetFiveGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayAnthropicClaudeSonnetFiveGlobalLiteLLMStream);
