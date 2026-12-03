import { WithUdayMoonshotAiKimiK2InstructConfig } from "@app/lib/llms/providers/fireworks/models/kimi_k2_instruct";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MoonshotAiKimiK2InstructGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k2_instruct_global_fireworks";

export class UdayMoonshotAiKimiK2InstructGlobalFireworksStream extends WithUdayMoonshotAiKimiK2InstructConfig(
  MoonshotAiKimiK2InstructGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMoonshotAiKimiK2InstructGlobalFireworksStream);
