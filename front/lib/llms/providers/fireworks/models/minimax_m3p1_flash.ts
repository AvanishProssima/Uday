import { FIREWORKS_MINIMAXM3P1FLASH_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksMinimaxM3p1FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksMinimaxM3p1FlashGlobalFireworksStream extends Base {
    static readonly displayName = "MiniMax M3.1 Flash (Fireworks)";
    static readonly description =
      "MiniMax's fast MoE model for coding and agentic tool use (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_MINIMAXM3P1FLASH_MODEL_CONFIG;
  }

  return UdayFireworksMinimaxM3p1FlashGlobalFireworksStream;
}
