import { ZAI_GLM_5P3_MODEL_CONFIG } from "@app/types/assistant/models/zai";

export function WithUdayZAiGlm53Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayZAiGlm53 extends Base {
    static readonly displayName = "GLM-5.3";
    static readonly description =
      "Z.ai's GLM-5.3 flagship with advanced coding and long-horizon agentic capabilities (1M context, via your Z.ai coding plan).";
    static readonly byok = true;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = ZAI_GLM_5P3_MODEL_CONFIG;
  }

  return UdayZAiGlm53;
}
