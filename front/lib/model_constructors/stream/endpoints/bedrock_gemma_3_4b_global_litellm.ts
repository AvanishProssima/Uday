import { WithGemma34bConfig } from "@app/lib/model_constructors/providers/bedrock/models/gemma_3_4b";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Gemma 3 4B (google.gemma-3-4b-it) via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-09-07: Bedrock Converse completion OK (T1 probe).
// Pricing: AWS Price List bulk API, AmazonBedrock offer, ap-southeast-2
// on-demand standard tier (USD/1M): https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/ap-southeast-2/index.csv
export class BedrockGemma34bGlobalLiteLLMStream extends WithGemma34bConfig(
  LiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 0.0412,
    standardOutput: 0.0824,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockGemma34bGlobalLiteLLMStream satisfies StreamEndpointConstructor;
