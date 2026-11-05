import { NOVA2LITE_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayNova2LiteConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayNova2Lite extends Base {
    static readonly displayName = "Nova 2 Lite";
    static readonly description =
      "Amazon's Nova 2 Lite with 1M context and strong agentic performance. Served on AWS Bedrock.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = NOVA2LITE_MODEL_CONFIG;
  }

  return UdayNova2Lite;
}
