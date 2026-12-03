import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { QWEN3P82P4TA95B } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 262144;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksQwen3p8A95bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksQwen3p8A95bGlobalFireworksStream extends Base {
    static readonly model = QWEN3P82P4TA95B;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksQwen3p8A95bGlobalFireworksStream;
}
