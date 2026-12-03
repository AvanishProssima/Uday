import { WithFireworksQwen4MaxConfig } from "@app/lib/model_constructors/providers/fireworks/models/qwen4_max";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksQwen4MaxGlobalFireworksStream extends WithFireworksQwen4MaxConfig(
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
FireworksQwen4MaxGlobalFireworksStream satisfies StreamEndpointConstructor;
