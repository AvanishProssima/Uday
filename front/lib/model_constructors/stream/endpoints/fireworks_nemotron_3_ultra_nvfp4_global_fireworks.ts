import { WithFireworksNemotron3UltraConfig } from "@app/lib/model_constructors/providers/fireworks/models/nemotron_3_ultra_nvfp4";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksNemotron3UltraGlobalFireworksStream extends WithFireworksNemotron3UltraConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.12,
    standardInput: 0.6,
    standardOutput: 2.4,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksNemotron3UltraGlobalFireworksStream satisfies StreamEndpointConstructor;
