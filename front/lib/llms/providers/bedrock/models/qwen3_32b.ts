import { QWEN332B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayQwen332bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayQwen332b extends Base {
    static readonly displayName = "Qwen3 32B";
    static readonly description =
      "Alibaba's compact Qwen3 model (32k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = QWEN332B_MODEL_CONFIG;
  }

  return UdayQwen332b;
}
