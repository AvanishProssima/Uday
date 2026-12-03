import { WithUdayFireworksHy4FlashConfig } from "@app/lib/llms/providers/fireworks/models/hy4_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksHy4Flash } from "@app/lib/model_constructors/stream/endpoints/fireworks_hy4_flash";

export class UdayFireworksHy4Flash extends WithUdayFireworksHy4FlashConfig(
  FireworksHy4Flash
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksHy4Flash);
