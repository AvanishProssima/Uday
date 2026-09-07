import { WithDustGlm47FlashConfig } from "@app/lib/llms/providers/bedrock/models/glm_4_7_flash";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockGlm47FlashGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_glm_4_7_flash_global_litellm";

// Bedrock-hosted alternate for GLM 4.7 Flash. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockGlm47FlashGlobalLiteLLMStream extends WithDustGlm47FlashConfig(
  BedrockGlm47FlashGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockGlm47FlashGlobalLiteLLMStream);
