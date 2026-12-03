import { WithZAiGlmFiveDotThreeConfig } from "@app/lib/model_constructors/providers/fireworks/models/glm_5p3";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { Z_AI_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class ZAiGlmFiveDotThreeGlobalFireworksStream extends WithZAiGlmFiveDotThreeConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.26,
    standardInput: 1.4,
    standardOutput: 4.4,
  };
  static readonly lab = Z_AI_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
ZAiGlmFiveDotThreeGlobalFireworksStream satisfies StreamEndpointConstructor;
