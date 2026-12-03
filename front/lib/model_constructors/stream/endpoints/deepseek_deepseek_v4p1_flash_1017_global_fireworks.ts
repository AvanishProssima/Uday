import { WithDeepSeekDeepSeekV4p1Flash1017Config } from "@app/lib/model_constructors/providers/fireworks/models/deepseek_v4p1_flash_1017";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream extends WithDeepSeekDeepSeekV4p1Flash1017Config(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03. Pricing estimated from the sibling size class (docs.fireworks.ai table has no line for this model) - TODO(2026-12-03): exact rates.
  static readonly tokenPricing = {
    cacheHit: 0.006,
    standardInput: 0.3,
    standardOutput: 1.2,
  };
  static readonly lab = DEEPSEEK_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream satisfies StreamEndpointConstructor;
