import { WithUdayFireworksNemotron3UltraConfig } from "@app/lib/llms/providers/fireworks/models/nemotron_3_ultra_nvfp4";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksNemotron3Ultra } from "@app/lib/model_constructors/stream/endpoints/fireworks_nemotron_3_ultra_nvfp4";

export class UdayFireworksNemotron3Ultra extends WithUdayFireworksNemotron3UltraConfig(
  FireworksNemotron3Ultra
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksNemotron3Ultra);
