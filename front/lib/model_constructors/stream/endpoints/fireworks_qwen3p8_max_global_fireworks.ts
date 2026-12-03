import { WithFireworksQwen3p8MaxConfig } from "@app/lib/model_constructors/providers/fireworks/models/qwen3p8_max";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksQwen3p8MaxGlobalFireworksStream extends WithFireworksQwen3p8MaxConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.25,
    standardInput: 2.0,
    standardOutput: 6.0,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksQwen3p8MaxGlobalFireworksStream satisfies StreamEndpointConstructor;
