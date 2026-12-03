import { FIREWORKS_GLM5P3FLASH_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayZAiGlmFiveDotThreeFlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayZAiGlmFiveDotThreeFlashGlobalFireworksStream extends Base {
    static readonly displayName = "GLM 5.3 Flash (Fireworks)";
    static readonly description =
      "GLM's fast flagship-tier model for everyday coding and agentic tasks (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_GLM5P3FLASH_MODEL_CONFIG;
  }

  return UdayZAiGlmFiveDotThreeFlashGlobalFireworksStream;
}
