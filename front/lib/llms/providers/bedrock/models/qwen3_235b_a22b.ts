import { QWEN3235BA22B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayQwen3235bA22bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayQwen3235bA22b extends Base {
    static readonly displayName = "Qwen3 235B A22B";
    static readonly description =
      "Alibaba's largest Qwen3 model (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = QWEN3235BA22B_MODEL_CONFIG;
  }

  return UdayQwen3235bA22b;
}
