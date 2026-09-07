import { WithMistral7bInstructConfig } from "@app/lib/model_constructors/providers/bedrock/models/mistral_7b_instruct";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Mistral 7B Instruct (mistral.mistral-7b-instruct-v0:2) via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-09-07: Bedrock Converse completion OK (T1 probe).
// Pricing: AWS Price List bulk API, AmazonBedrock offer, ap-southeast-2
// on-demand standard tier (USD/1M): https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/ap-southeast-2/index.csv
export class BedrockMistral7bInstructGlobalLiteLLMStream extends WithMistral7bInstructConfig(
  LiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 0.2,
    standardOutput: 0.26,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockMistral7bInstructGlobalLiteLLMStream satisfies StreamEndpointConstructor;
