import { WithMistralCodestralConfig } from "@app/lib/model_constructors/providers/mistral/models/codestral";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { MISTRAL_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Codestral via the LiteLLM proxy. Same model id as the native
// eu-mistral endpoint, so both resolve for `{ model: { eq } }`; the
// host-preference tiebreaker decides which wins. Unlike the native endpoint
// (region = EUROPE), Bedrock inference is region-pinned in the proxy
// config.yaml, so the Dust-side region is GLOBAL.
export class MistralCodestralGlobalLiteLLMStream extends WithMistralCodestralConfig(
  LiteLLMStream
) {
  // DISABLED 2026-08-11 — no Codestral model on Bedrock in ap-southeast-2 (or
  // any surveyed region); see Production Grade/ADR-002-aws-region-ap-southeast-2.md.
  // Kept registered so the exhaustive `satisfies Record<StreamEndpointId, …>`
  // guard + this class's tests stay intact. `filterDisabledEndpoints`
  // (sort_endpoints.ts) skips it in selection, so codestral is served by its
  // NATIVE Mistral endpoint even when PREFERRED_LLM_HOST=litellm. Remove this
  // flag to re-enable if Bedrock ships Codestral in-region.
  static readonly disabled = true;

  // Bedrock on-demand rates for Codestral (USD per 1M tokens).
  // !! TODO(verify): confirm against the target AWS account/region.
  static readonly tokenPricing = {
    standardInput: 0.9,
    standardOutput: 2.8,
  };

  static readonly lab = MISTRAL_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

MistralCodestralGlobalLiteLLMStream satisfies StreamEndpointConstructor;
