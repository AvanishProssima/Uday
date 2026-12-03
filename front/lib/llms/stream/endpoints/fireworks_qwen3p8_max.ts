import { WithUdayFireworksQwen3p8MaxConfig } from "@app/lib/llms/providers/fireworks/models/qwen3p8_max";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksQwen3p8Max } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen3p8_max";

export class UdayFireworksQwen3p8Max extends WithUdayFireworksQwen3p8MaxConfig(
  FireworksQwen3p8Max
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksQwen3p8Max);
