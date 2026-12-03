import { WithUdayFireworksQwen4MaxConfig } from "@app/lib/llms/providers/fireworks/models/qwen4_max";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksQwen4MaxGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen4_max_global_fireworks";

export class UdayFireworksQwen4MaxGlobalFireworksStream extends WithUdayFireworksQwen4MaxConfig(
  FireworksQwen4MaxGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksQwen4MaxGlobalFireworksStream);
