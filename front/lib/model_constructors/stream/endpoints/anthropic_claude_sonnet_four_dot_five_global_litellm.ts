import { WithAnthropicClaudeSonnetFourDotFiveConfig } from "@app/lib/model_constructors/providers/anthropic/models/claude_sonnet_four_dot_five";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { ANTHROPIC_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Claude Sonnet 4.5 via the LiteLLM proxy, served through the
// au. inference profile (ap-southeast-2 has no in-region Anthropic id).
// Live-verified 2026-09-07: Converse completion OK (T1 probe).
export class AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream extends WithAnthropicClaudeSonnetFourDotFiveConfig(
  LiteLLMStream
) {
  // Anthropic-on-Bedrock is Marketplace-billed in this account (no public
  // per-token Bedrock price); figures mirror the 4.6 sibling's first-party
  // reference rates. !! TODO(verify) once billing data exists.
  static readonly tokenPricing = {
    cacheCreated: 3.75,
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

AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream satisfies StreamEndpointConstructor;
