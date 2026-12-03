import { WithUdayZAiGlmFiveDotThreeConfig } from "@app/lib/llms/providers/fireworks/models/glm_5p3";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { ZAiGlmFiveDotThree } from "@app/lib/model_constructors/stream/endpoints/fireworks_glm_5p3";

export class UdayZAiGlmFiveDotThree extends WithUdayZAiGlmFiveDotThreeConfig(
  ZAiGlmFiveDotThree
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayZAiGlmFiveDotThree);
