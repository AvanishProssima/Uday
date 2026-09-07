import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { GPTOSS20B } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-oss-20b.html (verified 2026-09-07): openai.gpt-oss-20b-1:0 — 128_000 context, 16_000 max output.
const CONTEXT_SIZE = 128_000;
const MAX_OUTPUT_TOKENS = 16_000;

export function WithGptOss20bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class GptOss20b extends Base {
    static readonly model = GPTOSS20B;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return GptOss20b;
}
