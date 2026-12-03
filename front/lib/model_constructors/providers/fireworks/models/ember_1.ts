import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { EMBER1 } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 1048576;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksEmber1Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksEmber1GlobalFireworksStream extends Base {
    static readonly model = EMBER1;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksEmber1GlobalFireworksStream;
}
