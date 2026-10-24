import { GPTOSS120B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayGptOss120bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayGptOss120b extends Base {
    static readonly displayName = "GPT-OSS 120B";
    static readonly description =
      "OpenAI's largest open-weight model with always-on reasoning (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = GPTOSS120B_MODEL_CONFIG;
  }

  return UdayGptOss120b;
}
