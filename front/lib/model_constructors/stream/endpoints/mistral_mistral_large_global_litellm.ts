import { WithMistralLargeConfig } from "@app/lib/model_constructors/providers/mistral/models/mistral_large";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { MISTRAL_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Mistral Large via the LiteLLM proxy. Same model id as the
// native eu-mistral endpoint, so both resolve for `{ model: { eq } }`; the
// host-preference tiebreaker decides which wins. Unlike the native endpoint
// (region = EUROPE), Bedrock inference is region-pinned in the proxy
// config.yaml, so the Uday-side region is GLOBAL.
export class MistralMistralLargeGlobalLiteLLMStream extends WithMistralLargeConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for Mistral Large (USD per 1M tokens).
  // !! TODO(verify): confirm against the target AWS account/region.
  static readonly tokenPricing = {
    standardInput: 2.0,
    standardOutput: 6.0,
  };

  static readonly lab = MISTRAL_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

MistralMistralLargeGlobalLiteLLMStream satisfies StreamEndpointConstructor;
