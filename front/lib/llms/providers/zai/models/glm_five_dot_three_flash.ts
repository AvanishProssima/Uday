import { ZAI_GLM_5P3FLASH_MODEL_CONFIG } from "@app/types/assistant/models/zai";

export function WithDustZaiGlm53FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustZaiGlm53Flash extends Base {
    static readonly displayName = "GLM-5.3 Flash";
    static readonly description =
      "Z.ai's GLM-5.3-flash fast tier for high-throughput coding and agentic tasks (1M context, via your Z.ai coding plan).";
    static readonly byok = true;

    static readonly modelConfig = ZAI_GLM_5P3FLASH_MODEL_CONFIG;
  }

  return DustZaiGlm53Flash;
}
