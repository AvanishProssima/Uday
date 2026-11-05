import { WithUdayDevstral2123bConfig } from "@app/lib/llms/providers/bedrock/models/devstral_2_123b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockDevstral2123bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_devstral_2_123b_global_litellm";

// Bedrock-hosted alternate for Devstral 2 123B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockDevstral2123bGlobalLiteLLMStream extends WithUdayDevstral2123bConfig(
  BedrockDevstral2123bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockDevstral2123bGlobalLiteLLMStream);
