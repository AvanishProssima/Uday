import { WithUdayDeepSeekDeepSeekV4p1Flash1017Config } from "@app/lib/llms/providers/fireworks/models/deepseek_v4p1_flash_1017";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v4p1_flash_1017_global_fireworks";

export class UdayDeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream extends WithUdayDeepSeekDeepSeekV4p1Flash1017Config(
  DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayDeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream
);
