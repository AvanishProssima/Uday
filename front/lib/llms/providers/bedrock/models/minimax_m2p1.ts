import { MINIMAXM2P1_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayMinimaxM2p1Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayMinimaxM2p1 extends Base {
    static readonly displayName = "MiniMax M2.1";
    static readonly description =
      "MiniMax M2.1 with improved reasoning over M2 (196k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = MINIMAXM2P1_MODEL_CONFIG;
  }

  return UdayMinimaxM2p1;
}
