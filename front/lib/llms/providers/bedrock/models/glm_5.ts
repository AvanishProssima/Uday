import { GLM5_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayGlm5Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayGlm5 extends Base {
    static readonly displayName = "GLM 5";
    static readonly description =
      "Z.ai's GLM 5 flagship model for multi-step reasoning (200k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = GLM5_MODEL_CONFIG;
  }

  return UdayGlm5;
}
