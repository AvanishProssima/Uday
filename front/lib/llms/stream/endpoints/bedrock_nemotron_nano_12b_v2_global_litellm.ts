import { WithUdayNemotronNano12bV2Config } from "@app/lib/llms/providers/bedrock/models/nemotron_nano_12b_v2";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockNemotronNano12bV2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_nano_12b_v2_global_litellm";

// Bedrock-hosted alternate for Nemotron Nano 12B v2. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockNemotronNano12bV2GlobalLiteLLMStream extends WithUdayNemotronNano12bV2Config(
  BedrockNemotronNano12bV2GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockNemotronNano12bV2GlobalLiteLLMStream);
