import { WithUdayClaudeHaikuFourDotFive } from "@app/lib/llms/providers/anthropic/models/claude_haiku_four_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_haiku_four_dot_five_global_litellm";

// Bedrock-hosted alternate for Claude Haiku 4.5. No `endpointFilter` —
// available to every workspace that can use the native endpoint; selection is
// by host preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayAnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream extends WithUdayClaudeHaikuFourDotFive(
  AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream
);
