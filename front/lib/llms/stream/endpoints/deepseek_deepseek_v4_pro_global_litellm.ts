import { WithDustDeepSeekV4ProConfig } from "@app/lib/llms/providers/deepseek/models/deepseek_v4_pro";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { DeepSeekDeepSeekV4ProGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v4_pro_global_litellm";

// Bedrock-hosted alternate for DeepSeek V4 Pro. No `endpointFilter` — available
// to every workspace that can use the Fireworks endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustDeepSeekDeepSeekV4ProGlobalLiteLLMStream extends WithDustDeepSeekV4ProConfig(
  DeepSeekDeepSeekV4ProGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustDeepSeekDeepSeekV4ProGlobalLiteLLMStream);
