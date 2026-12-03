import { fireworksReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { NEMOTRONLIGHTNING3530BA3B } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 262144;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksNemotronLightning35Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksNemotronLightning35GlobalFireworksStream extends Base {
    static readonly model = NEMOTRONLIGHTNING3530BA3B;

    static readonly configSchema = fireworksReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksNemotronLightning35GlobalFireworksStream;
}
