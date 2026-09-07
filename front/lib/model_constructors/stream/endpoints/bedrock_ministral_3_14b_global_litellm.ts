import { WithMinistral314bConfig } from "@app/lib/model_constructors/providers/bedrock/models/ministral_3_14b";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Ministral 3 14B (mistral.ministral-3-14b-instruct) via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-09-07: Bedrock Converse completion OK (T1 probe).
// Pricing: AWS Price List bulk API, AmazonBedrock offer, ap-southeast-2
// on-demand standard tier (USD/1M): https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/ap-southeast-2/index.csv
export class BedrockMinistral314bGlobalLiteLLMStream extends WithMinistral314bConfig(
  LiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 0.206,
    standardOutput: 0.206,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockMinistral314bGlobalLiteLLMStream satisfies StreamEndpointConstructor;
