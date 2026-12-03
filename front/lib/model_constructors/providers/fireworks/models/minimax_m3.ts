import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { MINIMAXM3 } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 512000;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksMinimaxM3Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksMinimaxM3GlobalFireworksStream extends Base {
    static readonly model = MINIMAXM3;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksMinimaxM3GlobalFireworksStream;
}
