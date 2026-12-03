import { WithFireworksInkling2MiniConfig } from "@app/lib/model_constructors/providers/fireworks/models/inkling_2_mini";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksInkling2MiniGlobalFireworksStream extends WithFireworksInkling2MiniConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03. Pricing estimated from the sibling size class (docs.fireworks.ai table has no line for this model) - TODO(2026-12-03): exact rates.
  static readonly tokenPricing = {
    cacheHit: 0.03,
    standardInput: 0.15,
    standardOutput: 0.6,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksInkling2MiniGlobalFireworksStream satisfies StreamEndpointConstructor;
