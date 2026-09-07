import { WithDustGlm5Config } from "@app/lib/llms/providers/bedrock/models/glm_5";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockGlm5GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_glm_5_global_litellm";

// Bedrock-hosted alternate for GLM 5. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockGlm5GlobalLiteLLMStream extends WithDustGlm5Config(
  BedrockGlm5GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockGlm5GlobalLiteLLMStream);
