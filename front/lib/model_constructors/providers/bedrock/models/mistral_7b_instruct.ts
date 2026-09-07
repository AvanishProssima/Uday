import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { MISTRAL7BINSTRUCT } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-mistral-ai-mistral-7b-instruct.html (verified 2026-09-07): mistral.mistral-7b-instruct-v0:2 — 32_000 context, 4_000 max output.
const CONTEXT_SIZE = 32_000;
const MAX_OUTPUT_TOKENS = 4_000;

export function WithMistral7bInstructConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Mistral7bInstruct extends Base {
    static readonly model = MISTRAL7BINSTRUCT;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Mistral7bInstruct;
}
