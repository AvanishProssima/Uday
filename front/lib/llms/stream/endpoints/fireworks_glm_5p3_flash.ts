import { WithUdayZAiGlmFiveDotThreeFlashConfig } from "@app/lib/llms/providers/fireworks/models/glm_5p3_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { ZAiGlmFiveDotThreeFlash } from "@app/lib/model_constructors/stream/endpoints/fireworks_glm_5p3_flash";

export class UdayZAiGlmFiveDotThreeFlash extends WithUdayZAiGlmFiveDotThreeFlashConfig(
  ZAiGlmFiveDotThreeFlash
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayZAiGlmFiveDotThreeFlash);
