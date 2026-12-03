import { FIREWORKS_DEEPSEEKV4P1FLASH_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayDeepSeekDeepSeekV4p1FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayDeepSeekDeepSeekV4p1FlashGlobalFireworksStream extends Base {
    static readonly displayName = "DeepSeek V4.1 Flash (Fireworks)";
    static readonly description =
      "DeepSeek's fast V4.1 model with 1M context (served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_DEEPSEEKV4P1FLASH_MODEL_CONFIG;
  }

  return UdayDeepSeekDeepSeekV4p1FlashGlobalFireworksStream;
}
