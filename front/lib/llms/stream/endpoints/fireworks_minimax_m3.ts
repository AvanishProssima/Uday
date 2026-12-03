import { WithUdayFireworksMinimaxM3Config } from "@app/lib/llms/providers/fireworks/models/minimax_m3";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksMinimaxM3 } from "@app/lib/model_constructors/stream/endpoints/fireworks_minimax_m3";

export class UdayFireworksMinimaxM3 extends WithUdayFireworksMinimaxM3Config(
  FireworksMinimaxM3
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksMinimaxM3);
