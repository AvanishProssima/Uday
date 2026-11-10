import { WithUdayDeepSeekDeepSeekV4ProConfig } from "@app/lib/llms/providers/fireworks/models/deepseek_v4_pro";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekV4ProGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v4_pro_global_fireworks";

export class UdayDeepSeekDeepSeekV4ProGlobalFireworksStream extends WithUdayDeepSeekDeepSeekV4ProConfig(
  DeepSeekDeepSeekV4ProGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayDeepSeekDeepSeekV4ProGlobalFireworksStream);
