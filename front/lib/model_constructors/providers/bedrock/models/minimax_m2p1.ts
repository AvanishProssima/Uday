import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { MINIMAXM2P1 } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-minimax-minimax-m2-1.html (verified 2026-09-07): minimax.minimax-m2.1 — 196_000 context, 8_000 max output.
const CONTEXT_SIZE = 196_000;
const MAX_OUTPUT_TOKENS = 8_000;

export function WithMinimaxM2p1Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class MinimaxM2p1 extends Base {
    static readonly model = MINIMAXM2P1;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return MinimaxM2p1;
}
