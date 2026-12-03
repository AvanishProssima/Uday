import { WithUdayFireworksHy4FlashConfig } from "@app/lib/llms/providers/fireworks/models/hy4_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksHy4FlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_hy4_flash_global_fireworks";

export class UdayFireworksHy4FlashGlobalFireworksStream extends WithUdayFireworksHy4FlashConfig(
  FireworksHy4FlashGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksHy4FlashGlobalFireworksStream);
