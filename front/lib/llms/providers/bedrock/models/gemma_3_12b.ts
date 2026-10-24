import { GEMMA312B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayGemma312bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayGemma312b extends Base {
    static readonly displayName = "Gemma 3 12B";
    static readonly description =
      "Google's mid-size Gemma 3 model (128k context, image input). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = GEMMA312B_MODEL_CONFIG;
  }

  return UdayGemma312b;
}
