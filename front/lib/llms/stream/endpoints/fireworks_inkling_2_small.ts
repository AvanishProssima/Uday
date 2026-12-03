import { WithUdayFireworksInkling2SmallConfig } from "@app/lib/llms/providers/fireworks/models/inkling_2_small";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksInkling2Small } from "@app/lib/model_constructors/stream/endpoints/fireworks_inkling_2_small";

export class UdayFireworksInkling2Small extends WithUdayFireworksInkling2SmallConfig(
  FireworksInkling2Small
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksInkling2Small);
