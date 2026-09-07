import { WithDustDevstral2123bConfig } from "@app/lib/llms/providers/bedrock/models/devstral_2_123b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockDevstral2123bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_devstral_2_123b_global_litellm";

// Bedrock-hosted alternate for Devstral 2 123B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockDevstral2123bGlobalLiteLLMStream extends WithDustDevstral2123bConfig(
  BedrockDevstral2123bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockDevstral2123bGlobalLiteLLMStream);
