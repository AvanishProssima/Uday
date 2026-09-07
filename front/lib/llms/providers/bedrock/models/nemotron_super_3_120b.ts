import { NEMOTRONSUPER3120B_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithDustNemotronSuper3120bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustNemotronSuper3120b extends Base {
    static readonly displayName = "Nemotron Super 3 120B";
    static readonly description =
      "NVIDIA's Nemotron Super 3 model for agentic workloads (256k context). Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NEMOTRONSUPER3120B_MODEL_CONFIG;
  }

  return DustNemotronSuper3120b;
}
