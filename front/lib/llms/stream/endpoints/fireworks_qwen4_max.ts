import { WithUdayFireworksQwen4MaxConfig } from "@app/lib/llms/providers/fireworks/models/qwen4_max";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksQwen4Max } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen4_max";

export class UdayFireworksQwen4Max extends WithUdayFireworksQwen4MaxConfig(
  FireworksQwen4Max
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksQwen4Max);
