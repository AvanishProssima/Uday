import { QWEN3NEXT80B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayQwen3Next80bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayQwen3Next80b extends Base {
    static readonly displayName = "Qwen3 Next 80B";
    static readonly description =
      "Alibaba's efficient Qwen3 Next model (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = QWEN3NEXT80B_MODEL_CONFIG;
  }

  return UdayQwen3Next80b;
}
