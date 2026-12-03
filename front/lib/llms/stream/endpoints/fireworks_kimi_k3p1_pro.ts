import { WithUdayMoonshotAiKimiK3p1ProConfig } from "@app/lib/llms/providers/fireworks/models/kimi_k3p1_pro";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MoonshotAiKimiK3p1Pro } from "@app/lib/model_constructors/stream/endpoints/fireworks_kimi_k3p1_pro";

export class UdayMoonshotAiKimiK3p1Pro extends WithUdayMoonshotAiKimiK3p1ProConfig(
  MoonshotAiKimiK3p1Pro
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMoonshotAiKimiK3p1Pro);
