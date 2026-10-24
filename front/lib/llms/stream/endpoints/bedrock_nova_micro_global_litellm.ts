import { WithUdayNovaMicroConfig } from "@app/lib/llms/providers/bedrock/models/nova_micro";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockNovaMicroGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_micro_global_litellm";

// Bedrock-hosted alternate for Nova Micro. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockNovaMicroGlobalLiteLLMStream extends WithUdayNovaMicroConfig(
  BedrockNovaMicroGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockNovaMicroGlobalLiteLLMStream);
