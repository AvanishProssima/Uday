import { WithUdayZAiGlm53FlashConfig } from "@app/lib/llms/providers/zai/models/glm_five_dot_three_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { ZAiGlmFiveDotThreeFlashGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3flash_global_z_ai";

export class UdayZAiGlmFiveDotThreeFlashGlobalZaiStream extends WithUdayZAiGlm53FlashConfig(
  ZAiGlmFiveDotThreeFlashGlobalZaiStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayZAiGlmFiveDotThreeFlashGlobalZaiStream);
