import { KIMIK2THINKING_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithDustKimiK2ThinkingConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustKimiK2Thinking extends Base {
    static readonly displayName = "Kimi K2 Thinking";
    static readonly description =
      "Moonshot AI's Kimi K2 Thinking model for long-horizon reasoning (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = KIMIK2THINKING_MODEL_CONFIG;
  }

  return DustKimiK2Thinking;
}
