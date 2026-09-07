import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { GLM5 } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-zai-glm-5.html (verified 2026-09-07): zai.glm-5 — 200_000 context, 128_000 max output.
const CONTEXT_SIZE = 200_000;
const MAX_OUTPUT_TOKENS = 128_000;

export function WithGlm5Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Glm5 extends Base {
    static readonly model = GLM5;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Glm5;
}
