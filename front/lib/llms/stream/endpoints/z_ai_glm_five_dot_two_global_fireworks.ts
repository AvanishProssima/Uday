import { WithUdayZAiGlm52Config } from "@app/lib/llms/providers/fireworks/models/glm_five_dot_two";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { ZAiGlmFiveDotTwoGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_five_dot_two_global_fireworks";

export class UdayZAiGlmFiveDotTwoGlobalFireworksStream extends WithUdayZAiGlm52Config(
  ZAiGlmFiveDotTwoGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayZAiGlmFiveDotTwoGlobalFireworksStream);
