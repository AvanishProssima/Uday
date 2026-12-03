import { WithUdayDeepSeekDeepSeekV4p1FlashConfig } from "@app/lib/llms/providers/fireworks/models/deepseek_v4p1_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekV4p1FlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v4p1_flash_global_fireworks";

export class UdayDeepSeekDeepSeekV4p1FlashGlobalFireworksStream extends WithUdayDeepSeekDeepSeekV4p1FlashConfig(
  DeepSeekDeepSeekV4p1FlashGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayDeepSeekDeepSeekV4p1FlashGlobalFireworksStream);
