import { QWEN3CODERNEXT_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayQwen3CoderNextConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayQwen3CoderNext extends Base {
    static readonly displayName = "Qwen3 Coder Next";
    static readonly description =
      "Alibaba's newest Qwen3 coding model (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = QWEN3CODERNEXT_MODEL_CONFIG;
  }

  return UdayQwen3CoderNext;
}
