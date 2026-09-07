import { WithDustNovaMicroConfig } from "@app/lib/llms/providers/bedrock/models/nova_micro";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockNovaMicroGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_micro_global_litellm";

// Bedrock-hosted alternate for Nova Micro. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockNovaMicroGlobalLiteLLMStream extends WithDustNovaMicroConfig(
  BedrockNovaMicroGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockNovaMicroGlobalLiteLLMStream);
