import { WithUdayMoonshotAiKimiK2Dot6Config } from "@app/lib/llms/providers/fireworks/models/kimi_k2_dot_six";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MoonshotAiKimiK2Dot6GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k2_dot_six_global_fireworks";

export class UdayMoonshotAiKimiK2Dot6GlobalFireworksStream extends WithUdayMoonshotAiKimiK2Dot6Config(
  MoonshotAiKimiK2Dot6GlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMoonshotAiKimiK2Dot6GlobalFireworksStream);
