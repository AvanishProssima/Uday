import { WithGlm47FlashConfig } from "@app/lib/model_constructors/providers/bedrock/models/glm_4_7_flash";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted GLM 4.7 Flash (zai.glm-4.7-flash) via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-09-07: Bedrock Converse completion OK (T1 probe).
// Pricing: AWS Price List ap-southeast-2 on-demand standard tier (USD/1M).
export class BedrockGlm47FlashGlobalLiteLLMStream extends WithGlm47FlashConfig(
  LiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 0.07,
    standardOutput: 0.41,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockGlm47FlashGlobalLiteLLMStream satisfies StreamEndpointConstructor;
