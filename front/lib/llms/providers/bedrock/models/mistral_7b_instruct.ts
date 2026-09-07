import { MISTRAL7BINSTRUCT_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithDustMistral7bInstructConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustMistral7bInstruct extends Base {
    static readonly displayName = "Mistral 7B Instruct";
    static readonly description =
      "Mistral's original 7B instruct model (32k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = MISTRAL7BINSTRUCT_MODEL_CONFIG;
  }

  return DustMistral7bInstruct;
}
