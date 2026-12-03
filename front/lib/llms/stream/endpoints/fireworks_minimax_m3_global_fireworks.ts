import { WithUdayFireworksMinimaxM3Config } from "@app/lib/llms/providers/fireworks/models/minimax_m3";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksMinimaxM3GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_minimax_m3_global_fireworks";

export class UdayFireworksMinimaxM3GlobalFireworksStream extends WithUdayFireworksMinimaxM3Config(
  FireworksMinimaxM3GlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksMinimaxM3GlobalFireworksStream);
