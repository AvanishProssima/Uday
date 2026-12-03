import { FIREWORKS_NEMOTRONLIGHTNING_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksNemotronLightning35Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksNemotronLightning35GlobalFireworksStream extends Base {
    static readonly displayName = "Nemotron 3.5 Lightning 30B (Fireworks)";
    static readonly description =
      "NVIDIA's fast small MoE model for low-latency agentic work (262k context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_NEMOTRONLIGHTNING_MODEL_CONFIG;
  }

  return UdayFireworksNemotronLightning35GlobalFireworksStream;
}
