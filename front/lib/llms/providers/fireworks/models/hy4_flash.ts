import { FIREWORKS_HY4FLASH_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksHy4FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksHy4FlashGlobalFireworksStream extends Base {
    static readonly displayName = "Hy4 Flash (Fireworks)";
    static readonly description =
      "Fireworks' fast hybrid model for low-latency agentic tasks (524k context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_HY4FLASH_MODEL_CONFIG;
  }

  return UdayFireworksHy4FlashGlobalFireworksStream;
}
