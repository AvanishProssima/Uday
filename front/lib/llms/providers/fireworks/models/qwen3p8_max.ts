import { FIREWORKS_QWEN3P8MAX_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksQwen3p8MaxConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksQwen3p8MaxGlobalFireworksStream extends Base {
    static readonly displayName = "Qwen 3.8 Max (Fireworks)";
    static readonly description =
      "Qwen's max-tier flagship for complex reasoning and coding (131k context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_QWEN3P8MAX_MODEL_CONFIG;
  }

  return UdayFireworksQwen3p8MaxGlobalFireworksStream;
}
