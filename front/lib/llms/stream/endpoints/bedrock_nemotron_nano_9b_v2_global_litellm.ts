import { WithDustNemotronNano9bV2Config } from "@app/lib/llms/providers/bedrock/models/nemotron_nano_9b_v2";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockNemotronNano9bV2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_nano_9b_v2_global_litellm";

// Bedrock-hosted alternate for Nemotron Nano 9B v2. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockNemotronNano9bV2GlobalLiteLLMStream extends WithDustNemotronNano9bV2Config(
  BedrockNemotronNano9bV2GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockNemotronNano9bV2GlobalLiteLLMStream);
