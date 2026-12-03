import { fireworksConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { GLM_5P3_FLASH } from "@app/lib/model_constructors/types/models";
import { z } from "zod";

const CONTEXT_SIZE = 1048576;
const MAX_OUTPUT_TOKENS = 8192;
const DEFAULT_REASONING_EFFORT = "low";

// Live-probed 2026-12-03: accepts every reasoning effort through `high`
// (none/low drop reasoning_effort on the wire, mirroring the Fireworks
// mapping used across this directory).
const configSchema = fireworksConfigSchema.extend({
  reasoning: z
    .object({ effort: z.enum(["none", "low", "medium", "high"]) })
    .optional()
    .default({ effort: DEFAULT_REASONING_EFFORT }),
});

export function WithZAiGlmFiveDotThreeFlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class ZAiGlmFiveDotThreeFlash extends Base {
    static readonly model = GLM_5P3_FLASH;

    static readonly configSchema = configSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return ZAiGlmFiveDotThreeFlash;
}
