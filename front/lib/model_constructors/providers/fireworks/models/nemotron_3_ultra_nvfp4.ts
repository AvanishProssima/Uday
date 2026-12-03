import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { NEMOTRON3ULTRANVFP4 } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 262144;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksNemotron3UltraConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksNemotron3UltraGlobalFireworksStream extends Base {
    static readonly model = NEMOTRON3ULTRANVFP4;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksNemotron3UltraGlobalFireworksStream;
}
