import { WithDeepSeekV3Config } from "@app/lib/model_constructors/providers/bedrock/models/deepseek_v3";
import { DsmlLiteLLMStream } from "@app/lib/model_constructors/stream/clients/dsml";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted DeepSeek V3 via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-12-03: Bedrock Converse completion OK. Pricing estimated - TODO(2026-12-03): AWS Price List exact rates.
export class BedrockDeepSeekV3GlobalLiteLLMStream extends WithDeepSeekV3Config(
  DsmlLiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 0.5,
    standardOutput: 1.5,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockDeepSeekV3GlobalLiteLLMStream satisfies StreamEndpointConstructor;
