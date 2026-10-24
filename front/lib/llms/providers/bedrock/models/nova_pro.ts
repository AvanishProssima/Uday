import { NOVAPRO_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayNovaProConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayNovaPro extends Base {
    static readonly displayName = "Nova Pro";
    static readonly description =
      "Amazon's most capable Nova model for complex multimodal tasks (300k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NOVAPRO_MODEL_CONFIG;
  }

  return UdayNovaPro;
}
