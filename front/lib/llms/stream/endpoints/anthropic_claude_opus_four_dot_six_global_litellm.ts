import { WithUdayClaudeOpusFourDotSixConfig } from "@app/lib/llms/providers/anthropic/models/claude_opus_four_dot_six";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeOpusFourDotSixGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_six_global_litellm";

// Bedrock-hosted alternate for Claude Opus 4.6. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayAnthropicClaudeOpusFourDotSixGlobalLiteLLMStream extends WithUdayClaudeOpusFourDotSixConfig(
  AnthropicClaudeOpusFourDotSixGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayAnthropicClaudeOpusFourDotSixGlobalLiteLLMStream);
