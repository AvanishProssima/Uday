import { WithDustKimiK2p5Config } from "@app/lib/llms/providers/bedrock/models/kimi_k2p5";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { BedrockKimiK2p5GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k2p5_global_litellm";

// Bedrock-hosted alternate for Kimi K2.5. No `endpointFilter` — available to
// every workspace that can use the provider; selection is by host preference
// (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustBedrockKimiK2p5GlobalLiteLLMStream extends WithDustKimiK2p5Config(
  BedrockKimiK2p5GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustBedrockKimiK2p5GlobalLiteLLMStream);
