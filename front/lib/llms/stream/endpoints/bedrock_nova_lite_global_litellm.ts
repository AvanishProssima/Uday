import { WithUdayNovaLiteConfig } from "@app/lib/llms/providers/bedrock/models/nova_lite";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockNovaLiteGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_lite_global_litellm";

// Bedrock-hosted alternate for Nova Lite. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockNovaLiteGlobalLiteLLMStream extends WithUdayNovaLiteConfig(
  BedrockNovaLiteGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockNovaLiteGlobalLiteLLMStream);
