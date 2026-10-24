import { WithUdayGptOss20bConfig } from "@app/lib/llms/providers/bedrock/models/gpt_oss_20b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockGptOss20bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gpt_oss_20b_global_litellm";

// Bedrock-hosted alternate for GPT-OSS 20B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockGptOss20bGlobalLiteLLMStream extends WithUdayGptOss20bConfig(
  BedrockGptOss20bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockGptOss20bGlobalLiteLLMStream);
