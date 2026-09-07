import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { MIXTRAL8X7B } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-mistral-ai-mixtral-8x7b-instruct.html (verified 2026-09-07): mistral.mixtral-8x7b-instruct-v0:1 — 32_000 context, 4_000 max output.
const CONTEXT_SIZE = 32_000;
const MAX_OUTPUT_TOKENS = 4_000;

export function WithMixtral8x7bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Mixtral8x7b extends Base {
    static readonly model = MIXTRAL8X7B;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Mixtral8x7b;
}
