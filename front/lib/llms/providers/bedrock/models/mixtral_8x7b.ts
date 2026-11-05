import { MIXTRAL8X7B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayMixtral8x7bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayMixtral8x7b extends Base {
    static readonly displayName = "Mixtral 8x7B Instruct";
    static readonly description =
      "Mistral's Mixtral 8x7B sparse mixture-of-experts model (32k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = MIXTRAL8X7B_MODEL_CONFIG;
  }

  return UdayMixtral8x7b;
}
