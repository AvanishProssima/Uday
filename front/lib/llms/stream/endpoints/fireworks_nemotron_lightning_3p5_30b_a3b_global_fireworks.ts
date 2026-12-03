import { WithUdayFireworksNemotronLightning35Config } from "@app/lib/llms/providers/fireworks/models/nemotron_lightning_3p5_30b_a3b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksNemotronLightning35GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_nemotron_lightning_3p5_30b_a3b_global_fireworks";

export class UdayFireworksNemotronLightning35GlobalFireworksStream extends WithUdayFireworksNemotronLightning35Config(
  FireworksNemotronLightning35GlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksNemotronLightning35GlobalFireworksStream);
