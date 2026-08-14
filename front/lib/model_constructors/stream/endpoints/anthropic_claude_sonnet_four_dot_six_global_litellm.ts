import { WithAnthropicClaudeSonnetFourDotSixConfig } from "@app/lib/model_constructors/providers/anthropic/models/claude_sonnet_four_dot_six";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { ANTHROPIC_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Claude Sonnet 4.6 via the LiteLLM proxy. Same model id as the
// native anthropic-hosted endpoint, so request-time resolution
// (`{ model: { eq: CLAUDE_SONNET_4_6 } }`) finds both; the host-preference
// tiebreaker (sort_endpoints.ts) decides which wins.
export class AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream extends WithAnthropicClaudeSonnetFourDotSixConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for Claude Sonnet 4.6 (USD per 1M tokens).
  // !! TODO(verify): Bedrock pricing usually matches the native provider but
  // varies by region; confirm against the target AWS account.
  static readonly tokenPricing = {
    cacheCreated: 3.75,
    // 5m cache write = 1.25x base input; 1h cache write = 2x base input.
    shortCacheCreated: 3.75,
    longCacheCreated: 6.0,
    cacheHit: 0.3,
    standardInput: 3.0,
    standardOutput: 15.0,
  };

  static readonly lab = ANTHROPIC_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream satisfies StreamEndpointConstructor;
