import { WithZAiGlmFiveDotThreeFlashConfig } from "@app/lib/model_constructors/providers/fireworks/models/glm_5p3_flash";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { Z_AI_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class ZAiGlmFiveDotThreeFlashGlobalFireworksStream extends WithZAiGlmFiveDotThreeFlashConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.03,
    standardInput: 0.15,
    standardOutput: 0.5,
  };
  static readonly lab = Z_AI_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
ZAiGlmFiveDotThreeFlashGlobalFireworksStream satisfies StreamEndpointConstructor;
