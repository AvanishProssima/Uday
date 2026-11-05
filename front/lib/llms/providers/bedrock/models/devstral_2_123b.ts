import { DEVSTRAL2123B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayDevstral2123bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayDevstral2123b extends Base {
    static readonly displayName = "Devstral 2 123B";
    static readonly description =
      "Mistral's coding model for agentic software engineering (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = DEVSTRAL2123B_MODEL_CONFIG;
  }

  return UdayDevstral2123b;
}
