import { WithFireworksEmber1Config } from "@app/lib/model_constructors/providers/fireworks/models/ember_1";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksEmber1GlobalFireworksStream extends WithFireworksEmber1Config(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.3,
    standardInput: 3.0,
    standardOutput: 15.0,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksEmber1GlobalFireworksStream satisfies StreamEndpointConstructor;
