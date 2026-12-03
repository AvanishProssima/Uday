import { WithUdayZAiGlmFiveDotThreeConfig } from "@app/lib/llms/providers/fireworks/models/glm_5p3";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { ZAiGlmFiveDotThreeGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_fireworks";

export class UdayZAiGlmFiveDotThreeGlobalFireworksStream extends WithUdayZAiGlmFiveDotThreeConfig(
  ZAiGlmFiveDotThreeGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayZAiGlmFiveDotThreeGlobalFireworksStream);
