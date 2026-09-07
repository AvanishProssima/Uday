import { MAGISTRALSMALL2509_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithDustMagistralSmall2509Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustMagistralSmall2509 extends Base {
    static readonly displayName = "Magistral Small";
    static readonly description =
      "Mistral's reasoning model with image input (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = MAGISTRALSMALL2509_MODEL_CONFIG;
  }

  return DustMagistralSmall2509;
}
