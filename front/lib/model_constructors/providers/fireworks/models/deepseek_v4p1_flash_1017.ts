import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { DEEPSEEK_V4P1_FLASH_1017 } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 1048576;
const MAX_OUTPUT_TOKENS = 8192;

export function WithDeepSeekDeepSeekV4p1Flash1017Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream extends Base {
    static readonly model = DEEPSEEK_V4P1_FLASH_1017;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream;
}
