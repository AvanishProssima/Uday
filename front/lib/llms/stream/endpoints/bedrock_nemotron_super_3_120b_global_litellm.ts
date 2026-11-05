import { WithUdayNemotronSuper3120bConfig } from "@app/lib/llms/providers/bedrock/models/nemotron_super_3_120b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockNemotronSuper3120bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_super_3_120b_global_litellm";

// Bedrock-hosted alternate for Nemotron Super 3 120B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockNemotronSuper3120bGlobalLiteLLMStream extends WithUdayNemotronSuper3120bConfig(
  BedrockNemotronSuper3120bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockNemotronSuper3120bGlobalLiteLLMStream);
