import { dropTemperature } from "@app/lib/llms/stream/types/configuration";
import { CLAUDE_FABLE_5_DEFAULT_MODEL_CONFIG } from "@app/types/assistant/models/anthropic";

export function WithUdayClaudeFableFiveConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayClaudeFableFive extends Base {
    static readonly displayName = "Claude Fable 5";
    static readonly description =
      "Anthropic's Claude Fable 5 model, their most intelligent model, a new tier above Opus (250k context).";
    // Uday caps usable context at 250k; the model itself supports 1M.
    static readonly contextSize = 250_000;
    // Uday caps output at 64k; the model itself supports 128k.
    static readonly maxOutputTokens = 64_000;
    static readonly byok = true;
    // Anthropic rejects an explicit temperature for this model.
    static readonly configParsers = [dropTemperature];

    // Nest the legacy model config under a single `modelConfig` static (see
    // `UdayStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = CLAUDE_FABLE_5_DEFAULT_MODEL_CONFIG;
  }

  return UdayClaudeFableFive;
}
