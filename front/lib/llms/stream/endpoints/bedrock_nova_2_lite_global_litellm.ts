import { WithUdayNova2LiteConfig } from "@app/lib/llms/providers/bedrock/models/nova_2_lite";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockNova2LiteGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_2_lite_global_litellm";

// Bedrock-hosted alternate for Nova 2 Lite. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockNova2LiteGlobalLiteLLMStream extends WithUdayNova2LiteConfig(
  BedrockNova2LiteGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockNova2LiteGlobalLiteLLMStream);
