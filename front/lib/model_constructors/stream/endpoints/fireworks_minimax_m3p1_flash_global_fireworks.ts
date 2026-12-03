import { WithFireworksMinimaxM3p1FlashConfig } from "@app/lib/model_constructors/providers/fireworks/models/minimax_m3p1_flash";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksMinimaxM3p1FlashGlobalFireworksStream extends WithFireworksMinimaxM3p1FlashConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03. Pricing estimated from the sibling size class (docs.fireworks.ai table has no line for this model) - TODO(2026-12-03): exact rates.
  static readonly tokenPricing = {
    cacheHit: 0.06,
    standardInput: 0.3,
    standardOutput: 1.2,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksMinimaxM3p1FlashGlobalFireworksStream satisfies StreamEndpointConstructor;
