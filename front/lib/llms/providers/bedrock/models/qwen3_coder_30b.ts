import { QWEN3CODER30B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithDustQwen3Coder30bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustQwen3Coder30b extends Base {
    static readonly displayName = "Qwen3 Coder 30B";
    static readonly description =
      "Alibaba's compact Qwen3 coding model (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = QWEN3CODER30B_MODEL_CONFIG;
  }

  return DustQwen3Coder30b;
}
