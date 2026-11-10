import { MISTRALLARGE2402_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayMistralLarge2402Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayMistralLarge2402 extends Base {
    static readonly displayName = "Mistral Large 2 (2402)";
    static readonly description =
      "Mistral Large 2, the previous Mistral flagship (32k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = MISTRALLARGE2402_MODEL_CONFIG;
  }

  return UdayMistralLarge2402;
}
