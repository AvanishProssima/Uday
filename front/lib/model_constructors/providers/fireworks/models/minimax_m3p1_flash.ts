import { fireworksConfigSchema } from "@app/lib/model_constructors/providers/fireworks/inputConfig";
import { MINIMAXM3P1FLASH } from "@app/lib/model_constructors/types/models";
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

export function WithFireworksMinimaxM3p1FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class FireworksMinimaxM3p1Flash extends Base {
    static readonly model = MINIMAXM3P1FLASH;

    static readonly configSchema = configSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return FireworksMinimaxM3p1Flash;
}
