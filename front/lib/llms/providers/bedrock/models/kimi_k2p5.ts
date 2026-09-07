import { KIMIK2P5_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithDustKimiK2p5Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustKimiK2p5 extends Base {
    static readonly displayName = "Kimi K2.5";
    static readonly description =
      "Moonshot AI's Kimi K2.5 multimodal model (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = KIMIK2P5_MODEL_CONFIG;
  }

  return DustKimiK2p5;
}
