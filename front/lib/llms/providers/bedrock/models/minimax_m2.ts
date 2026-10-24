import { MINIMAXM2_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayMinimaxM2Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayMinimaxM2 extends Base {
    static readonly displayName = "MiniMax M2";
    static readonly description =
      "MiniMax's agentic reasoning model with 1M context. Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = MINIMAXM2_MODEL_CONFIG;
  }

  return UdayMinimaxM2;
}
