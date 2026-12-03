import { FIREWORKS_NEMOTRON3ULTRA_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksNemotron3UltraConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksNemotron3UltraGlobalFireworksStream extends Base {
    static readonly displayName = "Nemotron 3 Ultra (Fireworks)";
    static readonly description =
      "NVIDIA's frontier MoE model for reasoning and agentic work (262k context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_NEMOTRON3ULTRA_MODEL_CONFIG;
  }

  return UdayFireworksNemotron3UltraGlobalFireworksStream;
}
