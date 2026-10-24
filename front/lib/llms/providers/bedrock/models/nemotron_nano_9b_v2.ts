import { NEMOTRONNANO9BV2_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayNemotronNano9bV2Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayNemotronNano9bV2 extends Base {
    static readonly displayName = "Nemotron Nano 9B v2";
    static readonly description =
      "NVIDIA's compact Nemotron Nano model (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NEMOTRONNANO9BV2_MODEL_CONFIG;
  }

  return UdayNemotronNano9bV2;
}
