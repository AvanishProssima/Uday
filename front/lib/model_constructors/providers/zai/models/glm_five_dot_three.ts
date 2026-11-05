import { zaiConfigSchema } from "@app/lib/model_constructors/providers/zai/inputConfig";
import { GLM_5P3 } from "@app/lib/model_constructors/types/models";
import { z } from "zod";

const CONTEXT_SIZE = 1_000_000;
const MAX_OUTPUT_TOKENS = 131_072;

// GLM-5.3 supports none/high/maximal reasoning (mirrors the GLM-5.2 sibling
// on Fireworks); `none` drops reasoning, high/maximal reach the model.
// Defaults to maximal. Always-on thinking per Z.ai's docs: `none` may be
// ignored server-side, which is harmless (reasoning streams back as
// reasoning_content and is rendered, never re-sent).
const configSchema = zaiConfigSchema.extend({
  reasoning: z
    .object({ effort: z.enum(["none", "high", "maximal"]) })
    .optional()
    .default({ effort: "maximal" }),
});

// Mixin carrying shared config; runtime base differs per surface.
export function WithZAiGlm53Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class ZAiGlm53 extends Base {
    static readonly model = GLM_5P3;

    static readonly configSchema = configSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return ZAiGlm53;
}
