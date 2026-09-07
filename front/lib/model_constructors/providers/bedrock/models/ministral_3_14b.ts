import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { MINISTRAL314B } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-mistral-ai-ministral-14b-3-0.html (verified 2026-09-07): mistral.ministral-3-14b-instruct — 128_000 context, 8_000 max output.
const CONTEXT_SIZE = 128_000;
const MAX_OUTPUT_TOKENS = 8_000;

export function WithMinistral314bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Ministral314b extends Base {
    static readonly model = MINISTRAL314B;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Ministral314b;
}
