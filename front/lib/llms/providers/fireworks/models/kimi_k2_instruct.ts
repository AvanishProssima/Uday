import { FIREWORKS_KIMI_K2_INSTRUCT_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayMoonshotAiKimiK2InstructConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayMoonshotAiKimiK2Instruct extends Base {
    static readonly displayName = "Kimi K2 Instruct (Fireworks)";
    static readonly description =
      "Kimi's K2 Instruct model (131k context, served via Fireworks).";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = FIREWORKS_KIMI_K2_INSTRUCT_MODEL_CONFIG;
  }

  return UdayMoonshotAiKimiK2Instruct;
}
