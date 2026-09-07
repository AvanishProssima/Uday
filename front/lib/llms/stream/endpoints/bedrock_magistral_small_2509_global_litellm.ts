import { WithDustMagistralSmall2509Config } from "@app/lib/llms/providers/bedrock/models/magistral_small_2509";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockMagistralSmall2509GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_magistral_small_2509_global_litellm";

// Bedrock-hosted alternate for Magistral Small. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockMagistralSmall2509GlobalLiteLLMStream extends WithDustMagistralSmall2509Config(
  BedrockMagistralSmall2509GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockMagistralSmall2509GlobalLiteLLMStream);
