import { WithDustGptOss120bConfig } from "@app/lib/llms/providers/bedrock/models/gpt_oss_120b";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockGptOss120bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gpt_oss_120b_global_litellm";

// Bedrock-hosted alternate for GPT-OSS 120B. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockGptOss120bGlobalLiteLLMStream extends WithDustGptOss120bConfig(
  BedrockGptOss120bGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockGptOss120bGlobalLiteLLMStream);
