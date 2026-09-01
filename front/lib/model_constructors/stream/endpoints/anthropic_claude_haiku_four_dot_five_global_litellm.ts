import { WithAnthropicClaudeHaikuFourDotFiveConfig } from "@app/lib/model_constructors/providers/anthropic/models/claude_haiku_four_dot_five";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { ANTHROPIC_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Claude Haiku 4.5 (model id `claude-haiku-4-5-20251001`) via
// the LiteLLM proxy. Same model id as the native anthropic-hosted endpoint, so
// request-time resolution (`{ model: { eq: CLAUDE_HAIKU_4_5 } }`) finds both;
// the host-preference tiebreaker (sort_endpoints.ts) decides which wins.
export class AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream extends WithAnthropicClaudeHaikuFourDotFiveConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for Claude Haiku 4.5 (USD per 1M tokens).
  // !! TODO(verify): Bedrock pricing usually matches the native provider but
  // varies by region; confirm against the target AWS account.
  static readonly tokenPricing = {
    cacheCreated: 1.25,
    // 5m cache write = 1.25x base input; 1h cache write = 2x base input.
    shortCacheCreated: 1.25,
    longCacheCreated: 2.0,
    cacheHit: 0.1,
    standardInput: 1.0,
    standardOutput: 5.0,
  };

  static readonly lab = ANTHROPIC_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream satisfies StreamEndpointConstructor;
