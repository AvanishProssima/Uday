import { FIREWORKS_INKLING2MINI_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksInkling2MiniConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksInkling2MiniGlobalFireworksStream extends Base {
    static readonly displayName = "Inkling 2 Mini (Fireworks)";
    static readonly description =
      "Fireworks' mini model for fast, cheap tasks (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_INKLING2MINI_MODEL_CONFIG;
  }

  return UdayFireworksInkling2MiniGlobalFireworksStream;
}
