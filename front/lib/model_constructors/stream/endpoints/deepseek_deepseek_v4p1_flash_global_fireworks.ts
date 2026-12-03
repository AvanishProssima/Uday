import { WithDeepSeekDeepSeekV4p1FlashConfig } from "@app/lib/model_constructors/providers/fireworks/models/deepseek_v4p1_flash";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class DeepSeekDeepSeekV4p1FlashGlobalFireworksStream extends WithDeepSeekDeepSeekV4p1FlashConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.006,
    standardInput: 0.3,
    standardOutput: 1.2,
  };
  static readonly lab = DEEPSEEK_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
DeepSeekDeepSeekV4p1FlashGlobalFireworksStream satisfies StreamEndpointConstructor;
