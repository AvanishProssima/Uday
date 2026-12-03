import { FIREWORKS_QWEN4MAX_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksQwen4MaxConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksQwen4MaxGlobalFireworksStream extends Base {
    static readonly displayName = "Qwen 4 Max (Fireworks)";
    static readonly description =
      "Qwen's next-generation max-tier flagship (262k context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_QWEN4MAX_MODEL_CONFIG;
  }

  return UdayFireworksQwen4MaxGlobalFireworksStream;
}
