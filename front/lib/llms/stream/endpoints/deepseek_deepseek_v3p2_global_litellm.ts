import { WithUdayDeepSeekV3P2Config } from "@app/lib/llms/providers/deepseek/models/deepseek_v3p2";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekV3P2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v3p2_global_litellm";

// Bedrock-hosted alternate for DeepSeek V3.2. No `endpointFilter` — available
// to every workspace; selection is by host preference (sort_endpoints.ts) +
// model eq, not by workspace gating. The SOLE registered endpoint for
// deepseek-v3p2 (no native twin — see the model_constructors endpoint file
// for the no-fallback consequence).
export class UdayDeepSeekDeepSeekV3P2GlobalLiteLLMStream extends WithUdayDeepSeekV3P2Config(
  DeepSeekDeepSeekV3P2GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayDeepSeekDeepSeekV3P2GlobalLiteLLMStream);
