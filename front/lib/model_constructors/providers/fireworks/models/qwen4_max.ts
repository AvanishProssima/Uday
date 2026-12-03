import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { QWEN4MAX } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 262144;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksQwen4MaxConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksQwen4MaxGlobalFireworksStream extends Base {
    static readonly model = QWEN4MAX;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksQwen4MaxGlobalFireworksStream;
}
