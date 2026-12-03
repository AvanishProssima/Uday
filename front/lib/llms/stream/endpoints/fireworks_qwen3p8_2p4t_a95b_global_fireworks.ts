import { WithUdayFireworksQwen3p8A95bConfig } from "@app/lib/llms/providers/fireworks/models/qwen3p8_2p4t_a95b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksQwen3p8A95bGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen3p8_2p4t_a95b_global_fireworks";

export class UdayFireworksQwen3p8A95bGlobalFireworksStream extends WithUdayFireworksQwen3p8A95bConfig(
  FireworksQwen3p8A95bGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksQwen3p8A95bGlobalFireworksStream);
