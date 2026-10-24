import { GLM47FLASH_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayGlm47FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayGlm47Flash extends Base {
    static readonly displayName = "GLM 4.7 Flash";
    static readonly description =
      "Z.ai's fast, low-cost GLM 4.7 Flash model (203k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = GLM47FLASH_MODEL_CONFIG;
  }

  return UdayGlm47Flash;
}
