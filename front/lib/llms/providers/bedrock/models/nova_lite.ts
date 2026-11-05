import { NOVALITE_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayNovaLiteConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayNovaLite extends Base {
    static readonly displayName = "Nova Lite";
    static readonly description =
      "Amazon's fast, low-cost multimodal Nova model (300k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NOVALITE_MODEL_CONFIG;
  }

  return UdayNovaLite;
}
