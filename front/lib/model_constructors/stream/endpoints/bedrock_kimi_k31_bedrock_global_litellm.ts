import { WithKimiK31Config } from "@app/lib/model_constructors/providers/bedrock/models/kimi_k31_bedrock";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Kimi K3.1 (Bedrock) via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-12-03: Bedrock Converse completion OK. Pricing estimated - TODO(2026-12-03): AWS Price List exact rates.
export class BedrockKimiK31BedrockGlobalLiteLLMStream extends WithKimiK31Config(
  LiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 2.0,
    standardOutput: 10.0,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockKimiK31BedrockGlobalLiteLLMStream satisfies StreamEndpointConstructor;
