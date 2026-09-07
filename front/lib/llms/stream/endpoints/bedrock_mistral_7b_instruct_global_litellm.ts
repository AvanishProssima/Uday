import { WithDustMistral7bInstructConfig } from "@app/lib/llms/providers/bedrock/models/mistral_7b_instruct";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockMistral7bInstructGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_mistral_7b_instruct_global_litellm";

// Bedrock-hosted alternate for Mistral 7B Instruct. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockMistral7bInstructGlobalLiteLLMStream extends WithDustMistral7bInstructConfig(
  BedrockMistral7bInstructGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockMistral7bInstructGlobalLiteLLMStream);
