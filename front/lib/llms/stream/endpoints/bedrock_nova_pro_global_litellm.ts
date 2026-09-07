import { WithDustNovaProConfig } from "@app/lib/llms/providers/bedrock/models/nova_pro";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockNovaProGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_pro_global_litellm";

// Bedrock-hosted alternate for Nova Pro. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockNovaProGlobalLiteLLMStream extends WithDustNovaProConfig(
  BedrockNovaProGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockNovaProGlobalLiteLLMStream);
