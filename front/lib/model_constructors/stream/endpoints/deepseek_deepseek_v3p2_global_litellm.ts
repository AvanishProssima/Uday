import { WithDeepSeekV3P2Config } from "@app/lib/model_constructors/providers/deepseek/models/deepseek_v3p2";
import { DsmlLiteLLMStream } from "@app/lib/model_constructors/stream/clients/dsml";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted DeepSeek V3.2 via the LiteLLM proxy. deepseek-v3p2 is
// registered ONLY here — the Fireworks host carries deepseek-v4-pro (a
// different model id) and there is no native DeepSeek-API twin — so unlike
// the other 10 litellm-registered models this one has NO fallback: if the
// proxy is unreachable, deepseek-v3p2 has zero serving endpoints.
//
// Bedrock serves deepseek.v3.2 NATIVELY in ap-southeast-2 (verified
// 2026-08-11 via list-foundation-models — the R1 mapping this note once
// warned about was corrected in litellm/config.yaml then; deepseek-chat maps
// to the same Bedrock model).
export class DeepSeekDeepSeekV3P2GlobalLiteLLMStream extends WithDeepSeekV3P2Config(
  DsmlLiteLLMStream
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
