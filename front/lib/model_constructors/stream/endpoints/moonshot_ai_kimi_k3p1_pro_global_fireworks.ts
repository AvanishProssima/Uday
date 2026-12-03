import { WithMoonshotAiKimiK3p1ProConfig } from "@app/lib/model_constructors/providers/fireworks/models/kimi_k3p1_pro";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { MOONSHOT_AI_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class MoonshotAiKimiK3p1ProGlobalFireworksStream extends WithMoonshotAiKimiK3p1ProConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.2,
    standardInput: 2.0,
    standardOutput: 10.0,
  };
  static readonly lab = MOONSHOT_AI_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
MoonshotAiKimiK3p1ProGlobalFireworksStream satisfies StreamEndpointConstructor;
