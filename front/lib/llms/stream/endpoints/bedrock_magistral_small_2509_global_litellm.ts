import { WithUdayMagistralSmall2509Config } from "@app/lib/llms/providers/bedrock/models/magistral_small_2509";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockMagistralSmall2509GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_magistral_small_2509_global_litellm";

// Bedrock-hosted alternate for Magistral Small. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockMagistralSmall2509GlobalLiteLLMStream extends WithUdayMagistralSmall2509Config(
  BedrockMagistralSmall2509GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockMagistralSmall2509GlobalLiteLLMStream);
