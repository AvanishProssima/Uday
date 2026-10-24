import { WithUdayMoonshotAiKimiK2Dot5Config } from "@app/lib/llms/providers/fireworks/models/kimi_k2_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MoonshotAiKimiK2Dot5GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k2_dot_five_global_fireworks";

export class UdayMoonshotAiKimiK2Dot5GlobalFireworksStream extends WithUdayMoonshotAiKimiK2Dot5Config(
  MoonshotAiKimiK2Dot5GlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMoonshotAiKimiK2Dot5GlobalFireworksStream);
