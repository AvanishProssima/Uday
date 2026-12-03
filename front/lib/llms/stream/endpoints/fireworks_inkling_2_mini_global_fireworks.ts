import { WithUdayFireworksInkling2MiniConfig } from "@app/lib/llms/providers/fireworks/models/inkling_2_mini";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksInkling2MiniGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_inkling_2_mini_global_fireworks";

export class UdayFireworksInkling2MiniGlobalFireworksStream extends WithUdayFireworksInkling2MiniConfig(
  FireworksInkling2MiniGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksInkling2MiniGlobalFireworksStream);
