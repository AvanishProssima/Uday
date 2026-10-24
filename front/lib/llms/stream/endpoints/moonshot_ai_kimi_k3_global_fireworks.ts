import { WithUdayMoonshotAiKimiK3Config } from "@app/lib/llms/providers/fireworks/models/kimi_k3";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MoonshotAiKimiK3GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k3_global_fireworks";

export class UdayMoonshotAiKimiK3GlobalFireworksStream extends WithUdayMoonshotAiKimiK3Config(
  MoonshotAiKimiK3GlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMoonshotAiKimiK3GlobalFireworksStream);
