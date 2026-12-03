import { FIREWORKS_MINIMAXM3_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksMinimaxM3Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksMinimaxM3GlobalFireworksStream extends Base {
    static readonly displayName = "MiniMax M3 (Fireworks)";
    static readonly description =
      "MiniMax's MoE model for coding and agentic tool use (512k context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_MINIMAXM3_MODEL_CONFIG;
  }

  return UdayFireworksMinimaxM3GlobalFireworksStream;
}
