import { WithGlm5Config } from "@app/lib/model_constructors/providers/bedrock/models/glm_5";
import { DsmlLiteLLMStream } from "@app/lib/model_constructors/stream/clients/dsml";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted GLM 5 (zai.glm-5) via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-09-07: Bedrock Converse completion OK (T1 probe).
// Pricing: AWS Price List bulk API, AmazonBedrock offer, ap-southeast-2
// on-demand standard tier (USD/1M): https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/ap-southeast-2/index.csv
export class BedrockGlm5GlobalLiteLLMStream extends WithGlm5Config(
  DsmlLiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 1.03,
    standardOutput: 3.3,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockGlm5GlobalLiteLLMStream satisfies StreamEndpointConstructor;
