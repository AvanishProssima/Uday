import { FIREWORKS_DEEPSEEK_V4_PRO_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

// Dust-side config mixin for DeepSeek V4 Pro served via the LiteLLM proxy
// (Bedrock). There is no standalone Bedrock `ModelConfigurationType` for V4 Pro:
// the model surfaces in the dropdown via the Fireworks host config
// (FIREWORKS_DEEPSEEK_V4_PRO_MODEL_CONFIG), and this LiteLLM endpoint is an
// alternate *host* for that same model id. We reuse the Fireworks config for the
// `modelConfig` static (model identity is the same model), so no new dropdown
// entry is added.
//
// Known limitation: `modelConfig.providerId` reports "fireworks" even when this
// endpoint is selected, so telemetry/billing attributes V4 Pro traffic to
// Fireworks regardless of host. Acceptable for v1; revisit if Bedrock attribution
// is needed.
export function WithDustDeepSeekV4ProConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustDeepSeekV4Pro extends Base {
    static readonly displayName = "DeepSeek V4 Pro (Bedrock)";
    static readonly description =
      "DeepSeek's V4 Pro model served via Amazon Bedrock through the LiteLLM proxy.";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_DEEPSEEK_V4_PRO_MODEL_CONFIG;
  }

  return DustDeepSeekV4Pro;
}
