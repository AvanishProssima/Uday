import { WithDustZaiGlm53Config } from "@app/lib/llms/providers/zai/models/glm_five_dot_three";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { ZAiGlmFiveDotThreeGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_z_ai";

export class DustZAiGlmFiveDotThreeGlobalZaiStream extends WithDustZaiGlm53Config(
  ZAiGlmFiveDotThreeGlobalZaiStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustZAiGlmFiveDotThreeGlobalZaiStream);
