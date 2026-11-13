import { ZAI_GLM_5P3FLASH_MODEL_CONFIG } from "@app/types/assistant/models/zai";

export function WithUdayZAiGlm53FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayZAiGlm53Flash extends Base {
    static readonly displayName = "UDAY Anant Flash (Free)";
    static readonly description =
      "Uday Anant Flash (Free): the fast tier for high-throughput coding and agentic tasks (1M context), free on every plan.";
    static readonly byok = true;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = ZAI_GLM_5P3FLASH_MODEL_CONFIG;
  }

  return UdayZAiGlm53Flash;
}
