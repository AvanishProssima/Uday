import { WithUdayMoonshotAiKimiK3p1ProConfig } from "@app/lib/llms/providers/fireworks/models/kimi_k3p1_pro";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MoonshotAiKimiK3p1ProGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k3p1_pro_global_fireworks";

export class UdayMoonshotAiKimiK3p1ProGlobalFireworksStream extends WithUdayMoonshotAiKimiK3p1ProConfig(
  MoonshotAiKimiK3p1ProGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMoonshotAiKimiK3p1ProGlobalFireworksStream);
