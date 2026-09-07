import { WithDustNemotronNano330bConfig } from "@app/lib/llms/providers/bedrock/models/nemotron_nano_3_30b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockNemotronNano330bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_nano_3_30b_global_litellm";

// Bedrock-hosted alternate for Nemotron Nano 3 30B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockNemotronNano330bGlobalLiteLLMStream extends WithDustNemotronNano330bConfig(
  BedrockNemotronNano330bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockNemotronNano330bGlobalLiteLLMStream);
