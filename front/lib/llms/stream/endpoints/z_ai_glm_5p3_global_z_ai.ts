import { WithUdayZAiGlm53Config } from "@app/lib/llms/providers/zai/models/glm_five_dot_three";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { ZAiGlmFiveDotThreeGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_z_ai";

export class UdayZAiGlmFiveDotThreeGlobalZaiStream extends WithUdayZAiGlm53Config(
  ZAiGlmFiveDotThreeGlobalZaiStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayZAiGlmFiveDotThreeGlobalZaiStream);
