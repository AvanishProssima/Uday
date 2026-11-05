import { ZAI_GLM_5P3FLASH_MODEL_CONFIG } from "@app/types/assistant/models/zai";

export function WithUdayZAiGlm53FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayZAiGlm53Flash extends Base {
    static readonly displayName = "GLM-5.3 Flash";
    static readonly description =
      "Z.ai's GLM-5.3-flash fast tier for high-throughput coding and agentic tasks (1M context, via your Z.ai coding plan).";
    static readonly byok = true;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = ZAI_GLM_5P3FLASH_MODEL_CONFIG;
  }

  return UdayZAiGlm53Flash;
}
