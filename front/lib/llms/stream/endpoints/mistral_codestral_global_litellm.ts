import { WithDustMistralCodestralConfig } from "@app/lib/llms/providers/mistral/models/codestral";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { MistralCodestralGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/mistral_codestral_global_litellm";

// Bedrock-hosted alternate for Codestral. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustMistralCodestralGlobalLiteLLMStream extends WithDustMistralCodestralConfig(
  MistralCodestralGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustMistralCodestralGlobalLiteLLMStream);
