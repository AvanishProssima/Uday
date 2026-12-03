import { WithMoonshotAiKimiK2InstructConfig } from "@app/lib/model_constructors/providers/fireworks/models/kimi_k2_instruct";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { MOONSHOT_AI_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class MoonshotAiKimiK2InstructGlobalFireworksStream extends WithMoonshotAiKimiK2InstructConfig(
  FireworksStream
) {
  // https://fireworks.ai/models/fireworks/kimi-k2-instruct-0905
  static readonly tokenPricing = {
    cacheHit: 0.125,
    standardInput: 0.5,
    standardOutput: 2.5,
  };
  static readonly lab = MOONSHOT_AI_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
MoonshotAiKimiK2InstructGlobalFireworksStream satisfies StreamEndpointConstructor;
