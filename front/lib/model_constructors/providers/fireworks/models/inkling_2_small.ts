import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { INKLING2SMALL } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 1048576;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksInkling2SmallConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksInkling2SmallGlobalFireworksStream extends Base {
    static readonly model = INKLING2SMALL;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksInkling2SmallGlobalFireworksStream;
}
