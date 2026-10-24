import { WithUdayMinistral38bConfig } from "@app/lib/llms/providers/bedrock/models/ministral_3_8b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockMinistral38bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ministral_3_8b_global_litellm";

// Bedrock-hosted alternate for Ministral 3 8B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockMinistral38bGlobalLiteLLMStream extends WithUdayMinistral38bConfig(
  BedrockMinistral38bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockMinistral38bGlobalLiteLLMStream);
