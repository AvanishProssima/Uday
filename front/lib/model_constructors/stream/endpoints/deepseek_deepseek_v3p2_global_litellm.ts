import { WithDeepSeekV3P2Config } from "@app/lib/model_constructors/providers/deepseek/models/deepseek_v3p2";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted DeepSeek V3.2 via the LiteLLM proxy. Same model id
// (deepseek-v3p2) as the Fireworks-hosted endpoint (after legacy-id prefix
// stripping), so both resolve for `{ model: { eq } }`; the host-preference
// tiebreaker decides which wins.
//
// Bedrock serves deepseek.v3.2 NATIVELY in ap-southeast-2 (verified
// 2026-08-11 via list-foundation-models — the R1 mapping this note once
// warned about was corrected in litellm/config.yaml then; deepseek-chat maps
// to the same Bedrock model).
export class DeepSeekDeepSeekV3P2GlobalLiteLLMStream extends WithDeepSeekV3P2Config(
  LiteLLMStream
) {
  // Bedrock on-demand rates for DeepSeek (USD per 1M tokens).
  // !! TODO(verify): confirm against the target AWS account/region.
  static readonly tokenPricing = {
    cacheHit: 0.07,
    standardInput: 0.27,
    standardOutput: 1.1,
  };

  static readonly lab = DEEPSEEK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

DeepSeekDeepSeekV3P2GlobalLiteLLMStream satisfies StreamEndpointConstructor;
