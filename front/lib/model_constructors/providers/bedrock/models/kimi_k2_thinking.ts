import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { KIMIK2THINKING } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-moonshot-ai-kimi-k2-thinking.html (verified 2026-09-07): moonshot.kimi-k2-thinking — 256_000 context, 16_000 max output.
const CONTEXT_SIZE = 256_000;
const MAX_OUTPUT_TOKENS = 16_000;

export function WithKimiK2ThinkingConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class KimiK2Thinking extends Base {
    static readonly model = KIMIK2THINKING;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return KimiK2Thinking;
}
