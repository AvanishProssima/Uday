import { WithUdayFireworksEmber1Config } from "@app/lib/llms/providers/fireworks/models/ember_1";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksEmber1 } from "@app/lib/model_constructors/stream/endpoints/fireworks_ember_1";

export class UdayFireworksEmber1 extends WithUdayFireworksEmber1Config(
  FireworksEmber1
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksEmber1);
