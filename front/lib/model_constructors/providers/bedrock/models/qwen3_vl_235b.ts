import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { QWEN3VL235B } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-qwen-qwen3-vl-235b-a22b.html (verified 2026-09-07): qwen.qwen3-vl-235b-a22b — 256_000 context, 8_000 max output.
const CONTEXT_SIZE = 256_000;
const MAX_OUTPUT_TOKENS = 8_000;

export function WithQwen3Vl235bConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Qwen3Vl235b extends Base {
    static readonly model = QWEN3VL235B;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Qwen3Vl235b;
}
