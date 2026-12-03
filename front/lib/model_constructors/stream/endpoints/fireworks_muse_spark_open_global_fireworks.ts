import { WithFireworksMuseSparkOpenConfig } from "@app/lib/model_constructors/providers/fireworks/models/muse_spark_open";
import { FireworksStream } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { FIREWORKS_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class FireworksMuseSparkOpenGlobalFireworksStream extends WithFireworksMuseSparkOpenConfig(
  FireworksStream
) {
  // https://fireworks.ai/pricing - live-probed model 2026-12-03.
  static readonly tokenPricing = {
    cacheHit: 0.15,
    standardInput: 1.25,
    standardOutput: 4.25,
  };
  static readonly lab = FIREWORKS_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
FireworksMuseSparkOpenGlobalFireworksStream satisfies StreamEndpointConstructor;
