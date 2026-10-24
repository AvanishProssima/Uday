import { NEMOTRONNANO330B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayNemotronNano330bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayNemotronNano330b extends Base {
    static readonly displayName = "Nemotron Nano 3 30B";
    static readonly description =
      "NVIDIA's efficient Nemotron Nano 3 model (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NEMOTRONNANO330B_MODEL_CONFIG;
  }

  return UdayNemotronNano330b;
}
