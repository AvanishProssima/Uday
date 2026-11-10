import { FIREWORKS_DEEPSEEK_V3P2_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

// Uday-side config mixin for DeepSeek V3.2 served via the LiteLLM proxy
// (Bedrock). There is no standalone Bedrock `ModelConfigurationType` for V3.2:
// the model surfaces in the dropdown via the Fireworks host config
// (FIREWORKS_DEEPSEEK_V3P2_MODEL_CONFIG), and this LiteLLM endpoint is an
// alternate *host* for that same model id. We reuse the Fireworks config for the
// `modelConfig` static (model identity — context size, vision, etc. — is the
// same model), so no new dropdown entry is added.
//
// Known limitation: `modelConfig.providerId` reports "fireworks" even when this
// endpoint is selected, so telemetry/billing attributes V3.2 traffic to
// Fireworks regardless of host. Acceptable for v1; revisit if Bedrock attribution
// is needed.
export function WithUdayDeepSeekV3P2Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayDeepSeekV3P2 extends Base {
    static readonly displayName = "DeepSeek V3.2 (Bedrock)";
    static readonly description =
      "DeepSeek's V3.2 model served via Amazon Bedrock through the LiteLLM proxy.";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_DEEPSEEK_V3P2_MODEL_CONFIG;
  }

  return UdayDeepSeekV3P2;
}
