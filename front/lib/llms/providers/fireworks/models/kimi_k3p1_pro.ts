import { FIREWORKS_KIMIK3P1PRO_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayMoonshotAiKimiK3p1ProConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayMoonshotAiKimiK3p1ProGlobalFireworksStream extends Base {
    static readonly displayName = "Kimi K3.1 Pro (Fireworks)";
    static readonly description =
      "Moonshot AI's pro-tier flagship for complex coding and long-horizon agentic work (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_KIMIK3P1PRO_MODEL_CONFIG;
  }

  return UdayMoonshotAiKimiK3p1ProGlobalFireworksStream;
}
