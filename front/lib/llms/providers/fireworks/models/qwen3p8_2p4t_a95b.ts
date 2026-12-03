import { FIREWORKS_QWEN3P8A95B_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksQwen3p8A95bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksQwen3p8A95bGlobalFireworksStream extends Base {
    static readonly displayName = "Qwen 3.8 2.4T A95B (Fireworks)";
    static readonly description =
      "Qwen's 2.4T-parameter MoE flagship for complex reasoning (262k context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_QWEN3P8A95B_MODEL_CONFIG;
  }

  return UdayFireworksQwen3p8A95bGlobalFireworksStream;
}
