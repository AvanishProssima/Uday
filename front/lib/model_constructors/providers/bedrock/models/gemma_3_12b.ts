import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { GEMMA312B } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-google-gemma-3-12b-it.html (verified 2026-09-07): google.gemma-3-12b-it — 128_000 context, 8_000 max output.
const CONTEXT_SIZE = 128_000;
const MAX_OUTPUT_TOKENS = 8_000;

export function WithGemma312bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Gemma312b extends Base {
    static readonly model = GEMMA312B;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Gemma312b;
}
