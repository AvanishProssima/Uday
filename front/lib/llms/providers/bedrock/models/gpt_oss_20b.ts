import { GPTOSS20B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayGptOss20bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayGptOss20b extends Base {
    static readonly displayName = "GPT-OSS 20B";
    static readonly description =
      "OpenAI's compact open-weight model with always-on reasoning (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = GPTOSS20B_MODEL_CONFIG;
  }

  return UdayGptOss20b;
}
