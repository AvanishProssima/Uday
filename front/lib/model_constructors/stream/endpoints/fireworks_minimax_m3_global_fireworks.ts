import { WithFireworksMinimaxM3Config } from "@app/lib/model_constructors/providers/fireworks/models/minimax_m3";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksMinimaxM3GlobalFireworksStream extends WithFireworksMinimaxM3Config(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.06,
    standardInput: 0.3,
    standardOutput: 1.2,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksMinimaxM3GlobalFireworksStream satisfies StreamEndpointConstructor;
