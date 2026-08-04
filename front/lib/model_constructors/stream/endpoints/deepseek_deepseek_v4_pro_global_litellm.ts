import { WithDeepSeekV4ProConfig } from "@app/lib/model_constructors/providers/deepseek/models/deepseek_v4_pro";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted DeepSeek V4 Pro via the LiteLLM proxy. Same model id
// (deepseek-v4-pro) as the Fireworks-hosted endpoint (after legacy-id prefix
// stripping), so both resolve for `{ model: { eq } }`; the host-preference
// tiebreaker decides which wins.
//
// !! NOTE: Bedrock currently exposes DeepSeek-R1 (us.deepseek.r1-v1:0), not V4
// Pro. The proxy alias maps deepseek-v4-pro → R1 (a different model). Verify a
// V4 Pro Bedrock profile exists before relying on this endpoint.
export class DeepSeekDeepSeekV4ProGlobalLiteLLMStream extends WithDeepSeekV4ProConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for DeepSeek (USD per 1M tokens).
  // !! TODO(verify): confirm against the target AWS account/region.
  static readonly tokenPricing = {
    cacheHit: 0.14,
    standardInput: 1.74,
    standardOutput: 3.48,
  };

  static readonly lab = DEEPSEEK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

DeepSeekDeepSeekV4ProGlobalLiteLLMStream satisfies StreamEndpointConstructor;
