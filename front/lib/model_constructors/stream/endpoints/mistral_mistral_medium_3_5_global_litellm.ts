import { WithMistralMedium35Config } from "@app/lib/model_constructors/providers/mistral/models/mistral_medium_3_5";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { MISTRAL_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Mistral Medium 3.5 via the LiteLLM proxy. Same model id as
// the native eu-mistral endpoint, so both resolve for
// `{ model: { eq } }`; the host-preference tiebreaker decides which wins.
// Unlike the native endpoint (region = EUROPE), Bedrock inference is
// region-pinned in the proxy config.yaml, so the Dust-side region is GLOBAL.
export class MistralMistralMedium35GlobalLiteLLMStream extends WithMistralMedium35Config(
  LiteLLMStream
) {
  // DISABLED 2026-08-11 — no mistral-medium model on Bedrock in ap-southeast-2
  // (or any surveyed region); see Production Grade/ADR-002-aws-region-ap-southeast-2.md.
  // Kept registered so the exhaustive `satisfies Record<StreamEndpointId, …>`
  // guard + this class's tests stay intact. `filterDisabledEndpoints`
  // (sort_endpoints.ts) skips it in selection, so mistral-medium-3-5 is served
  // by its NATIVE Mistral endpoint even when PREFERRED_LLM_HOST=litellm. Remove
  // this flag to re-enable if Bedrock ships it in-region.
  static readonly disabled = true;

  // Bedrock on-demand rates for Mistral Medium 3.5 (USD per 1M tokens).
  // !! TODO(verify): confirm against the target AWS account/region.
  static readonly tokenPricing = {
    standardInput: 1.5,
    standardOutput: 7.5,
  };

  static readonly lab = MISTRAL_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

MistralMistralMedium35GlobalLiteLLMStream satisfies StreamEndpointConstructor;
