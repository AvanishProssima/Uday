import { WithUdayMinistral314bConfig } from "@app/lib/llms/providers/bedrock/models/ministral_3_14b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockMinistral314bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ministral_3_14b_global_litellm";

// Bedrock-hosted alternate for Ministral 3 14B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockMinistral314bGlobalLiteLLMStream extends WithUdayMinistral314bConfig(
  BedrockMinistral314bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockMinistral314bGlobalLiteLLMStream);
