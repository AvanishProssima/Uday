import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { GLM47 } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-zai-glm-4-7.html (verified 2026-09-07): zai.glm-4.7 — 203_000 context, 4_000 max output.
const CONTEXT_SIZE = 203_000;
const MAX_OUTPUT_TOKENS = 4_000;

export function WithGlm47Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Glm47 extends Base {
    static readonly model = GLM47;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Glm47;
}
