import {
  disableReasoningWhenForcingTool,
  dropTemperature,
} from "@app/lib/llms/stream/types/configuration";
import { CLAUDE_OPUS_4_7_DEFAULT_MODEL_CONFIG } from "@app/types/assistant/models/anthropic";

export function WithUdayClaudeOpusFourDotSevenConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayClaudeOpusFourDotSeven extends Base {
    static readonly displayName = "Claude Opus 4.7";
    static readonly description =
      "Anthropic's Claude Opus 4.7 model, an advanced model with a step-change improvement in agentic coding (250k context).";
    // Uday caps usable context at 250k; the model itself supports 1M.
    static readonly contextSize = 250_000;
    // Uday caps output at 64k; the model itself supports 128k.
    static readonly maxOutputTokens = 64_000;
    static readonly byok = true;
    // Anthropic rejects an explicit temperature for this model.
    static readonly configParsers = [
      disableReasoningWhenForcingTool,
      dropTemperature,
    ];

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = CLAUDE_OPUS_4_7_DEFAULT_MODEL_CONFIG;
  }

  return UdayClaudeOpusFourDotSeven;
}
