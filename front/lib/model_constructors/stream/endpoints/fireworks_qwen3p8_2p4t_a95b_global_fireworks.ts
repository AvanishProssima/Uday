import { WithFireworksQwen3p8A95bConfig } from "@app/lib/model_constructors/providers/fireworks/models/qwen3p8_2p4t_a95b";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksQwen3p8A95bGlobalFireworksStream extends WithFireworksQwen3p8A95bConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03. Pricing estimated from the sibling size class (docs.fireworks.ai table has no line for this model) - TODO(2026-12-03): exact rates.
  static readonly tokenPricing = {
    cacheHit: 0.25,
    standardInput: 2.0,
    standardOutput: 6.0,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksQwen3p8A95bGlobalFireworksStream satisfies StreamEndpointConstructor;
