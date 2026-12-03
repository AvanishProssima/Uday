import { WithFireworksHy4FlashConfig } from "@app/lib/model_constructors/providers/fireworks/models/hy4_flash";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksHy4FlashGlobalFireworksStream extends WithFireworksHy4FlashConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03. Pricing estimated from the sibling size class (docs.fireworks.ai table has no line for this model) - TODO(2026-12-03): exact rates.
  static readonly tokenPricing = {
    cacheHit: 0.03,
    standardInput: 0.15,
    standardOutput: 0.5,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksHy4FlashGlobalFireworksStream satisfies StreamEndpointConstructor;
