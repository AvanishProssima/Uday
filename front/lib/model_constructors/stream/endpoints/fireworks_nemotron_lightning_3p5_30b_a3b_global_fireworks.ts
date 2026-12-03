import { WithFireworksNemotronLightning35Config } from "@app/lib/model_constructors/providers/fireworks/models/nemotron_lightning_3p5_30b_a3b";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksNemotronLightning35GlobalFireworksStream extends WithFireworksNemotronLightning35Config(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.01,
    standardInput: 0.05,
    standardOutput: 0.2,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksNemotronLightning35GlobalFireworksStream satisfies StreamEndpointConstructor;
