import { zaiConfigSchema } from "@app/lib/model_constructors/providers/zai/inputConfig";
import { GLM_5P3FLASH } from "@app/lib/model_constructors/types/models";
import { z } from "zod";

const CONTEXT_SIZE = 1_000_000;
const MAX_OUTPUT_TOKENS = 131_072;

// GLM-5.3-flash is the fast tier: light reasoning only. Defaults to low.
const configSchema = zaiConfigSchema.extend({
  reasoning: z
    .object({ effort: z.enum(["none", "low", "medium"]) })
    .optional()
    .default({ effort: "low" }),
});

export function WithZaiGlm53FlashConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class ZaiGlm53Flash extends Base {
    static readonly model = GLM_5P3FLASH;

    static readonly configSchema = configSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return ZaiGlm53Flash;
}
