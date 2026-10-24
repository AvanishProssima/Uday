import { GEMMA327B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayGemma327bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayGemma327b extends Base {
    static readonly displayName = "Gemma 3 27B";
    static readonly description =
      "Google's largest Gemma 3 model (128k context, image input). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = GEMMA327B_MODEL_CONFIG;
  }

  return UdayGemma327b;
}
