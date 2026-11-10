import { GLM47_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayGlm47Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayGlm47 extends Base {
    static readonly displayName = "GLM 4.7";
    static readonly description =
      "Z.ai's GLM 4.7 model (203k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = GLM47_MODEL_CONFIG;
  }

  return UdayGlm47;
}
