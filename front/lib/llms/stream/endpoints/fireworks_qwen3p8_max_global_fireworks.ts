import { WithUdayFireworksQwen3p8MaxConfig } from "@app/lib/llms/providers/fireworks/models/qwen3p8_max";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksQwen3p8MaxGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen3p8_max_global_fireworks";

export class UdayFireworksQwen3p8MaxGlobalFireworksStream extends WithUdayFireworksQwen3p8MaxConfig(
  FireworksQwen3p8MaxGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksQwen3p8MaxGlobalFireworksStream);
