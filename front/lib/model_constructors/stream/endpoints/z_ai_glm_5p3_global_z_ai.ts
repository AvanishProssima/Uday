import { WithZAiGlm53Config } from "@app/lib/model_constructors/providers/zai/models/glm_five_dot_three";
import { DsmlZAiStream } from "@app/lib/model_constructors/stream/clients/dsml";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { Z_AI_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class ZAiGlmFiveDotThreeGlobalZaiStream extends WithZAiGlm53Config(
  DsmlZAiStream
) {
  // Z.ai PaaS list rates (the coding plan itself bills credits, not tokens);
  // display/cost-tracking only. https://models.dev/providers/zai
  static readonly tokenPricing = {
    standardInput: 1.4,
    standardOutput: 4.4,
  };

  static readonly lab = Z_AI_LAB;

  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

ZAiGlmFiveDotThreeGlobalZaiStream satisfies StreamEndpointConstructor;
