import { WithNemotronSuper3120bConfig } from "@app/lib/model_constructors/providers/bedrock/models/nemotron_super_3_120b";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Nemotron Super 3 120B (nvidia.nemotron-super-3-120b) via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-09-07: Bedrock Converse completion OK (T1 probe).
// Pricing: AWS Price List ap-southeast-2 on-demand standard tier (USD/1M).
export class BedrockNemotronSuper3120bGlobalLiteLLMStream extends WithNemotronSuper3120bConfig(
  LiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 0.15,
    standardOutput: 0.67,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockNemotronSuper3120bGlobalLiteLLMStream satisfies StreamEndpointConstructor;
