import { WithErgo1Config } from "@app/lib/model_constructors/providers/bedrock/models/ergo_1";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { BEDROCK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Ergo 1 via the LiteLLM proxy, ap-southeast-2.
// Live-verified 2026-12-03: Bedrock Converse completion OK. Pricing estimated - TODO(2026-12-03): AWS Price List exact rates.
export class BedrockErgo1GlobalLiteLLMStream extends WithErgo1Config(
  LiteLLMStream
) {
  static readonly tokenPricing = {
    cacheHit: 0,
    standardInput: 1.0,
    standardOutput: 4.0,
  };

  static readonly lab = BEDROCK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

BedrockErgo1GlobalLiteLLMStream satisfies StreamEndpointConstructor;
