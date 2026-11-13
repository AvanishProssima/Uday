import { ZAI_GLM_5P3_MODEL_CONFIG } from "@app/types/assistant/models/zai";

export function WithUdayZAiGlm53Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayZAiGlm53 extends Base {
    static readonly displayName = "UDAY Anant (Free)";
    static readonly description =
      "Uday Anant (Free): advanced coding and long-horizon agentic model with a 1M-token context, free on every plan.";
    static readonly byok = true;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = ZAI_GLM_5P3_MODEL_CONFIG;
  }

  return UdayZAiGlm53;
}
