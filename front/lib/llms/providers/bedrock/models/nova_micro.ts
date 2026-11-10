import { NOVAMICRO_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayNovaMicroConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayNovaMicro extends Base {
    static readonly displayName = "Nova Micro";
    static readonly description =
      "Amazon's ultra-light text-only Nova model (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NOVAMICRO_MODEL_CONFIG;
  }

  return UdayNovaMicro;
}
