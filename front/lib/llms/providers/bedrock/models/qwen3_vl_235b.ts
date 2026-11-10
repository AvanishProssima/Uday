import { QWEN3VL235B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayQwen3Vl235bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayQwen3Vl235b extends Base {
    static readonly displayName = "Qwen3 VL 235B";
    static readonly description =
      "Alibaba's Qwen3 vision-language model for visual reasoning (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = QWEN3VL235B_MODEL_CONFIG;
  }

  return UdayQwen3Vl235b;
}
