import { fireworksThinkingOnlyReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { GLM_5P3 } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 1048576;
const MAX_OUTPUT_TOKENS = 8192;

export function WithZAiGlmFiveDotThreeConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class ZAiGlmFiveDotThreeGlobalFireworksStream extends Base {
    static readonly model = GLM_5P3;

    static readonly configSchema = fireworksThinkingOnlyReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return ZAiGlmFiveDotThreeGlobalFireworksStream;
}
