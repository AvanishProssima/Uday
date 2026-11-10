import { WithUdayGlm47Config } from "@app/lib/llms/providers/bedrock/models/glm_4_7";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockGlm47GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_glm_4_7_global_litellm";

// Bedrock-hosted alternate for GLM 4.7. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayBedrockGlm47GlobalLiteLLMStream extends WithUdayGlm47Config(
  BedrockGlm47GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockGlm47GlobalLiteLLMStream);
