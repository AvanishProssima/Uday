import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { MINISTRAL38B } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-mistral-ai-ministral-3-8b.html (verified 2026-09-07): mistral.ministral-3-8b-instruct — 128_000 context, 8_000 max output.
const CONTEXT_SIZE = 128_000;
const MAX_OUTPUT_TOKENS = 8_000;

export function WithMinistral38bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Ministral38b extends Base {
    static readonly model = MINISTRAL38B;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Ministral38b;
}
