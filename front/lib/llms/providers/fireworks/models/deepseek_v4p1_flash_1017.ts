import { FIREWORKS_DEEPSEEKV4P1FLASH1017_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayDeepSeekDeepSeekV4p1Flash1017Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayDeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream extends Base {
    static readonly displayName = "DeepSeek V4.1 Flash (1017) (Fireworks)";
    static readonly description =
      "DeepSeek's fast V4.1 model, 1017 build, with 1M context (served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_DEEPSEEKV4P1FLASH1017_MODEL_CONFIG;
  }

  return UdayDeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream;
}
