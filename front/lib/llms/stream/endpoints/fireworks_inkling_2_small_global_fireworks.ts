import { WithUdayFireworksInkling2SmallConfig } from "@app/lib/llms/providers/fireworks/models/inkling_2_small";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksInkling2SmallGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_inkling_2_small_global_fireworks";

export class UdayFireworksInkling2SmallGlobalFireworksStream extends WithUdayFireworksInkling2SmallConfig(
  FireworksInkling2SmallGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksInkling2SmallGlobalFireworksStream);
