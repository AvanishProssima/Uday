import {
  disableReasoningWhenForcingTool,
  dropTemperatureWhenReasoning,
} from "@app/lib/llms/stream/types/configuration";
import { CLAUDE_4_5_SONNET_DEFAULT_MODEL_CONFIG } from "@app/types/assistant/models/anthropic";

export function WithUdayClaudeSonnetFourDotFiveConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayClaudeSonnetFourDotFive extends Base {
    static readonly displayName = "Claude Sonnet 4.5";
    static readonly description =
      "Anthropic's Claude Sonnet 4.5 model with enhanced reasoning and tool use (200k context).";
    static readonly byok = true;
    // Same reasoning/temperature interactions as the 4.6 sibling.
    static readonly configParsers = [
      disableReasoningWhenForcingTool,
      dropTemperatureWhenReasoning,
    ];

    static readonly modelConfig = CLAUDE_4_5_SONNET_DEFAULT_MODEL_CONFIG;
  }

  return UdayClaudeSonnetFourDotFive;
}
