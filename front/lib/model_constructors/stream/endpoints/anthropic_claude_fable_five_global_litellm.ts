import { WithAnthropicClaudeFableFiveConfig } from "@app/lib/model_constructors/providers/anthropic/models/claude_fable_five";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { ANTHROPIC_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Claude Fable 5 via the LiteLLM proxy. Same model id as the
// native anthropic-hosted endpoint, so request-time resolution
// (`{ model: { eq: CLAUDE_FABLE_5 } }`) finds both; the host-preference
// tiebreaker (sort_endpoints.ts) decides which wins.
export class AnthropicClaudeFableFiveGlobalLiteLLMStream extends WithAnthropicClaudeFableFiveConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for Claude Fable 5 (USD per 1M tokens).
  // !! TODO(verify): Bedrock pricing usually matches the native provider but
  // varies by region; confirm against the target AWS account.
  static readonly tokenPricing = {
    cacheCreated: 12.5,
    // 5m cache write = 1.25x base input; 1h cache write = 2x base input.
    shortCacheCreated: 12.5,
    longCacheCreated: 20.0,
    cacheHit: 1.0,
    standardInput: 10.0,
    standardOutput: 50.0,
  };

  static readonly lab = ANTHROPIC_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

AnthropicClaudeFableFiveGlobalLiteLLMStream satisfies StreamEndpointConstructor;
