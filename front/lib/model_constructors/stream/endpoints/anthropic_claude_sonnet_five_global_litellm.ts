import { WithAnthropicClaudeSonnetFiveConfig } from "@app/lib/model_constructors/providers/anthropic/models/claude_sonnet_five";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { ANTHROPIC_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Claude Sonnet 5 via the LiteLLM proxy. Same model id as the
// native anthropic-hosted endpoint, so request-time resolution
// (`{ model: { eq: CLAUDE_SONNET_5 } }`) finds both; the host-preference
// tiebreaker (sort_endpoints.ts) decides which wins.
export class AnthropicClaudeSonnetFiveGlobalLiteLLMStream extends WithAnthropicClaudeSonnetFiveConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for Claude Sonnet 5 (USD per 1M tokens).
  // !! TODO(verify): Bedrock pricing usually matches the native provider but
  // varies by region; confirm against the target AWS account.
  static readonly tokenPricing = {
    cacheCreated: 2.5,
    shortCacheCreated: 2.5,
    longCacheCreated: 4.0,
    cacheHit: 0.2,
    standardInput: 2.0,
    standardOutput: 10.0,
  };

  static readonly lab = ANTHROPIC_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

AnthropicClaudeSonnetFiveGlobalLiteLLMStream satisfies StreamEndpointConstructor;
