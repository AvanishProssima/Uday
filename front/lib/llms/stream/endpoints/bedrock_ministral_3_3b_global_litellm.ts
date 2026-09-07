import { WithDustMinistral33bConfig } from "@app/lib/llms/providers/bedrock/models/ministral_3_3b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockMinistral33bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ministral_3_3b_global_litellm";

// Bedrock-hosted alternate for Ministral 3 3B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockMinistral33bGlobalLiteLLMStream extends WithDustMinistral33bConfig(
  BedrockMinistral33bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockMinistral33bGlobalLiteLLMStream);
