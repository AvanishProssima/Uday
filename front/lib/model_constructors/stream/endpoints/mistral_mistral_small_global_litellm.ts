import { WithMistralSmallConfig } from "@app/lib/model_constructors/providers/mistral/models/mistral_small";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { MISTRAL_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted Mistral Small via the LiteLLM proxy. Same model id as the
// native eu-mistral endpoint, so both resolve for `{ model: { eq } }`; the
// host-preference tiebreaker decides which wins. Unlike the native endpoint
// (region = EUROPE), Bedrock inference is region-pinned in the proxy
// config.yaml, so the Dust-side region is GLOBAL.
export class MistralMistralSmallGlobalLiteLLMStream extends WithMistralSmallConfig(
  LiteLLMStream
) {
  // DISABLED 2026-08-11 — no mistral-small-2503 on Bedrock; ap-southeast-2 has
  // no small build at all (and no surveyed region has 2503). See
  // Production Grade/ADR-002-aws-region-ap-southeast-2.md. Kept registered so the
  // exhaustive `satisfies Record<StreamEndpointId, …>` guard + this class's
  // tests stay intact. `filterDisabledEndpoints` (sort_endpoints.ts) skips it in
  // selection, so mistral-small is served by its NATIVE Mistral endpoint even
  // when PREFERRED_LLM_HOST=litellm. Remove this flag to re-enable if Bedrock
  // ships it in-region.
  static readonly disabled = true;

  // Bedrock on-demand rates for Mistral Small (USD per 1M tokens).
  // !! TODO(verify): confirm against the target AWS account/region.
  static readonly tokenPricing = {
    standardInput: 0.9,
    standardOutput: 2.8,
  };

  static readonly lab = MISTRAL_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

MistralMistralSmallGlobalLiteLLMStream satisfies StreamEndpointConstructor;
