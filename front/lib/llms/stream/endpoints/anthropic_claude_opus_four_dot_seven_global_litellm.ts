import { WithDustClaudeOpusFourDotSevenConfig } from "@app/lib/llms/providers/anthropic/models/claude_opus_four_dot_seven";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_seven_global_litellm";

// Bedrock-hosted alternate for Claude Opus 4.7. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustAnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream extends WithDustClaudeOpusFourDotSevenConfig(
  AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(
  DustAnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream
);
