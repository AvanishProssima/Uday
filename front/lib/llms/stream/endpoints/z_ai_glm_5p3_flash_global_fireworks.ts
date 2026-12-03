import { WithUdayZAiGlmFiveDotThreeFlashConfig } from "@app/lib/llms/providers/fireworks/models/glm_5p3_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { ZAiGlmFiveDotThreeFlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_flash_global_fireworks";

export class UdayZAiGlmFiveDotThreeFlashGlobalFireworksStream extends WithUdayZAiGlmFiveDotThreeFlashConfig(
  ZAiGlmFiveDotThreeFlashGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayZAiGlmFiveDotThreeFlashGlobalFireworksStream);
