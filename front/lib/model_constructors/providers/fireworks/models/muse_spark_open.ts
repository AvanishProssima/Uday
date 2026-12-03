import { fireworksThinkingOnlyReasoningConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { MUSESPARKOPEN } from "@app/lib/model_constructors/types/models";

const CONTEXT_SIZE = 1048576;
const MAX_OUTPUT_TOKENS = 8192;

export function WithFireworksMuseSparkOpenConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksMuseSparkOpenGlobalFireworksStream extends Base {
    static readonly model = MUSESPARKOPEN;

    static readonly configSchema = fireworksThinkingOnlyReasoningConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksMuseSparkOpenGlobalFireworksStream;
}
