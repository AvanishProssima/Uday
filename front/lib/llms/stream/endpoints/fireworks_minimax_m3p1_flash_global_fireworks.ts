import { WithUdayFireworksMinimaxM3p1FlashConfig } from "@app/lib/llms/providers/fireworks/models/minimax_m3p1_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksMinimaxM3p1FlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_minimax_m3p1_flash_global_fireworks";

export class UdayFireworksMinimaxM3p1FlashGlobalFireworksStream extends WithUdayFireworksMinimaxM3p1FlashConfig(
  FireworksMinimaxM3p1FlashGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksMinimaxM3p1FlashGlobalFireworksStream);
