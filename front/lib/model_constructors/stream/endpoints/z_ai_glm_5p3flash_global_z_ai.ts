import { WithZAiGlm53FlashConfig } from "@app/lib/model_constructors/providers/zai/models/glm_five_dot_three_flash";
import { DsmlZAiStream } from "@app/lib/model_constructors/stream/clients/dsml";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { Z_AI_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class ZAiGlmFiveDotThreeFlashGlobalZaiStream extends WithZAiGlm53FlashConfig(
  DsmlZAiStream
) {
  // Z.ai PaaS list rates (the coding plan itself bills credits, not tokens);
  // display/cost-tracking only. https://models.dev/providers/zai
  static readonly tokenPricing = {
    standardInput: 0.15,
    standardOutput: 0.5,
  };

  static readonly lab = Z_AI_LAB;

  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

ZAiGlmFiveDotThreeFlashGlobalZaiStream satisfies StreamEndpointConstructor;
