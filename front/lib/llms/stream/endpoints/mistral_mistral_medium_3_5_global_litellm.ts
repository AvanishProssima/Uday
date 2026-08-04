import { WithDustMistralMedium35Config } from "@app/lib/llms/providers/mistral/models/mistral_medium_3_5";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { MistralMistralMedium35GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_medium_3_5_global_litellm";

// Bedrock-hosted alternate for Mistral Medium 3.5. No `endpointFilter` —
// available to every workspace that can use the native endpoint; selection is
// by host preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustMistralMistralMedium35GlobalLiteLLMStream extends WithDustMistralMedium35Config(
  MistralMistralMedium35GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustMistralMistralMedium35GlobalLiteLLMStream);
