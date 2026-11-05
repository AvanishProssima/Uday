import { WithUdayNemotronNano9bV2Config } from "@app/lib/llms/providers/bedrock/models/nemotron_nano_9b_v2";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockNemotronNano9bV2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_nano_9b_v2_global_litellm";

// Bedrock-hosted alternate for Nemotron Nano 9B v2. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockNemotronNano9bV2GlobalLiteLLMStream extends WithUdayNemotronNano9bV2Config(
  BedrockNemotronNano9bV2GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockNemotronNano9bV2GlobalLiteLLMStream);
