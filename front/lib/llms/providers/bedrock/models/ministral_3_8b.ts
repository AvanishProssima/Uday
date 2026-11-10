import { MINISTRAL38B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayMinistral38bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayMinistral38b extends Base {
    static readonly displayName = "Ministral 3 8B";
    static readonly description =
      "Mistral's compact Ministral 3 model (128k context, image input). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = MINISTRAL38B_MODEL_CONFIG;
  }

  return UdayMinistral38b;
}
