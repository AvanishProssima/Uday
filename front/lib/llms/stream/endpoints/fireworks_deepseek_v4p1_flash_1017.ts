import { WithUdayDeepSeekDeepSeekV4p1Flash1017Config } from "@app/lib/llms/providers/fireworks/models/deepseek_v4p1_flash_1017";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekV4p1Flash1017 } from "@app/lib/model_constructors/stream/endpoints/fireworks_deepseek_v4p1_flash_1017";

export class UdayDeepSeekDeepSeekV4p1Flash1017 extends WithUdayDeepSeekDeepSeekV4p1Flash1017Config(
  DeepSeekDeepSeekV4p1Flash1017
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayDeepSeekDeepSeekV4p1Flash1017);
