import { QWEN3CODER480B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayQwen3Coder480bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayQwen3Coder480b extends Base {
    static readonly displayName = "Qwen3 Coder 480B";
    static readonly description =
      "Alibaba's largest Qwen3 coding model (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = QWEN3CODER480B_MODEL_CONFIG;
  }

  return UdayQwen3Coder480b;
}
