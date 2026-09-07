import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { QWEN3CODERNEXT } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-qwen-qwen3-coder-next.html (verified 2026-09-07): qwen.qwen3-coder-next — 256_000 context, 16_000 max output.
const CONTEXT_SIZE = 256_000;
const MAX_OUTPUT_TOKENS = 16_000;

export function WithQwen3CoderNextConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Qwen3CoderNext extends Base {
    static readonly model = QWEN3CODERNEXT;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Qwen3CoderNext;
}
