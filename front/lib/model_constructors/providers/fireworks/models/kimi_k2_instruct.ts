import { fireworksConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { KIMI_K2_INSTRUCT } from "@app/lib/model_constructors/types/models";
import { z } from "zod";

const CONTEXT_SIZE = 131_072;
const MAX_OUTPUT_TOKENS = 2_048;
const DEFAULT_REASONING_EFFORT = "low";

// Kimi K2 Instruct is a non-thinking model: every effort maps to no
// reasoning_effort (default chain-of-thought), mirroring the none/low arm of
// the K2.5/K2.6 mapping.
const configSchema = fireworksConfigSchema.extend({
  reasoning: z
    .object({ effort: z.enum(["none", "low"]) })
    .optional()
    .default({ effort: DEFAULT_REASONING_EFFORT }),
});

export function WithMoonshotAiKimiK2InstructConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class MoonshotAiKimiK2Instruct extends Base {
    static readonly model = KIMI_K2_INSTRUCT;

    static readonly configSchema = configSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return MoonshotAiKimiK2Instruct;
}
