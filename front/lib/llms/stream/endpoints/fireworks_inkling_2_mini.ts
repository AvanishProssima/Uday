import { WithUdayFireworksInkling2MiniConfig } from "@app/lib/llms/providers/fireworks/models/inkling_2_mini";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksInkling2Mini } from "@app/lib/model_constructors/stream/endpoints/fireworks_inkling_2_mini";

export class UdayFireworksInkling2Mini extends WithUdayFireworksInkling2MiniConfig(
  FireworksInkling2Mini
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksInkling2Mini);
