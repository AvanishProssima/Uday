import { WithUdayDeepSeekDeepSeekV4p1FlashConfig } from "@app/lib/llms/providers/fireworks/models/deepseek_v4p1_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekV4p1Flash } from "@app/lib/model_constructors/stream/endpoints/fireworks_deepseek_v4p1_flash";

export class UdayDeepSeekDeepSeekV4p1Flash extends WithUdayDeepSeekDeepSeekV4p1FlashConfig(
  DeepSeekDeepSeekV4p1Flash
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayDeepSeekDeepSeekV4p1Flash);
