import { WithAnthropicClaudeOpusFourDotSevenConfig } from "@app/lib/model_constructors/providers/anthropic/models/claude_opus_four_dot_seven";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { ANTHROPIC_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Claude Opus 4.7 via the LiteLLM proxy. Same model id as the
// native anthropic-hosted endpoint, so request-time resolution
// (`{ model: { eq: CLAUDE_OPUS_4_7 } }`) finds both; the host-preference
// tiebreaker (sort_endpoints.ts) decides which wins.
export class AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream extends WithAnthropicClaudeOpusFourDotSevenConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for Claude Opus 4.7 (USD per 1M tokens).
  // !! TODO(verify): Bedrock pricing usually matches the native provider but
  // varies by region; confirm against the target AWS account.
  static readonly tokenPricing = {
    cacheCreated: 6.25,
    // 5m cache write = 1.25x base input; 1h cache write = 2x base input.
    shortCacheCreated: 6.25,
    longCacheCreated: 10.0,
    cacheHit: 0.5,
    standardInput: 5.0,
    standardOutput: 25.0,
  };

  static readonly lab = ANTHROPIC_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream satisfies StreamEndpointConstructor;
