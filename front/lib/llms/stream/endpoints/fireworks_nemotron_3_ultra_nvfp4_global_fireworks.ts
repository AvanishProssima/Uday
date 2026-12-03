import { WithUdayFireworksNemotron3UltraConfig } from "@app/lib/llms/providers/fireworks/models/nemotron_3_ultra_nvfp4";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksNemotron3UltraGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_nemotron_3_ultra_nvfp4_global_fireworks";

export class UdayFireworksNemotron3UltraGlobalFireworksStream extends WithUdayFireworksNemotron3UltraConfig(
  FireworksNemotron3UltraGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksNemotron3UltraGlobalFireworksStream);
