import { ZAI_SUPPORTED_REASONING_EFFORTS } from "@app/lib/model_constructors/providers/zai/reasoning_efforts";
import { inputConfigSchema } from "@app/lib/model_constructors/types/input/configuration";
import { z } from "zod";

// Widest Z.ai reasoning contract; per-model schemas narrow it. Z.ai has no
// explicit prompt-cache key (automatic context caching).
export const zaiConfigSchema = inputConfigSchema.extend({
  reasoning: z
    .object({
      effort: z.enum(ZAI_SUPPORTED_REASONING_EFFORTS),
    })
    .optional(),
  cacheKey: z.undefined(),
});

export type ZAIInputConfig = z.infer<typeof zaiConfigSchema>;
