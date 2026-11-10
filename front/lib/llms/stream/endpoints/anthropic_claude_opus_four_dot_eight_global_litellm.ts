import { WithUdayClaudeOpusFourDotEightConfig } from "@app/lib/llms/providers/anthropic/models/claude_opus_four_dot_eight";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeOpusFourDotEightGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_eight_global_litellm";

// Bedrock-hosted alternate for Claude Opus 4.8. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayAnthropicClaudeOpusFourDotEightGlobalLiteLLMStream extends WithUdayClaudeOpusFourDotEightConfig(
  AnthropicClaudeOpusFourDotEightGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeOpusFourDotEightGlobalLiteLLMStream
);
