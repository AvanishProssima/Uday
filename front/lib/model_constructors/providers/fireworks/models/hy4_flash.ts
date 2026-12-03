import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { HY4FLASH } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 524288;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksHy4FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksHy4FlashGlobalFireworksStream extends Base {
    static readonly model = HY4FLASH;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksHy4FlashGlobalFireworksStream;
}
