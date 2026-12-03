import { WithUdayFireworksEmber1Config } from "@app/lib/llms/providers/fireworks/models/ember_1";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksEmber1GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_ember_1_global_fireworks";

export class UdayFireworksEmber1GlobalFireworksStream extends WithUdayFireworksEmber1Config(
  FireworksEmber1GlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksEmber1GlobalFireworksStream);
