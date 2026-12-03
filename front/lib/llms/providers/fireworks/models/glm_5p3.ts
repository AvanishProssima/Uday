import { FIREWORKS_GLM5P3_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayZAiGlmFiveDotThreeConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayZAiGlmFiveDotThreeGlobalFireworksStream extends Base {
    static readonly displayName = "GLM 5.3 (Fireworks)";
    static readonly description =
      "GLM's flagship MoE model for coding and long-horizon agentic work (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_GLM5P3_MODEL_CONFIG;
  }

  return UdayZAiGlmFiveDotThreeGlobalFireworksStream;
}
