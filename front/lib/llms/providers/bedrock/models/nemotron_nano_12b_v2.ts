import { NEMOTRONNANO12BV2_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithDustNemotronNano12bV2Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustNemotronNano12bV2 extends Base {
    static readonly displayName = "Nemotron Nano 12B v2";
    static readonly description =
      "NVIDIA's compact Nemotron Nano vision-language model (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NEMOTRONNANO12BV2_MODEL_CONFIG;
  }

  return DustNemotronNano12bV2;
}
