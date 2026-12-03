import { FIREWORKS_MUSESPARKOPEN_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksMuseSparkOpenConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksMuseSparkOpenGlobalFireworksStream extends Base {
    static readonly displayName = "Muse Spark Open (Fireworks)";
    static readonly description =
      "Fireworks' open creative model for agentic and coding work (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_MUSESPARKOPEN_MODEL_CONFIG;
  }

  return UdayFireworksMuseSparkOpenGlobalFireworksStream;
}
