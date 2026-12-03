import { WithUdayFireworksNemotronLightning35Config } from "@app/lib/llms/providers/fireworks/models/nemotron_lightning_3p5_30b_a3b";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksNemotronLightning35 } from "@app/lib/model_constructors/stream/endpoints/fireworks_nemotron_lightning_3p5_30b_a3b";

export class UdayFireworksNemotronLightning35 extends WithUdayFireworksNemotronLightning35Config(
  FireworksNemotronLightning35
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksNemotronLightning35);
