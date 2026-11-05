import { WithDustZAiGlm53FlashConfig } from "@app/lib/llms/providers/zai/models/glm_five_dot_three_flash";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { ZAiGlmFiveDotThreeFlashGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3flash_global_z_ai";

export class DustZAiGlmFiveDotThreeFlashGlobalZaiStream extends WithDustZAiGlm53FlashConfig(
  ZAiGlmFiveDotThreeFlashGlobalZaiStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustZAiGlmFiveDotThreeFlashGlobalZaiStream);
