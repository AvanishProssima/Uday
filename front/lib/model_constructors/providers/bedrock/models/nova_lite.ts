import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { NOVALITE } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-lite.html (verified 2026-09-07): amazon.nova-lite-v1:0 — 300_000 context, 5_000 max output.
const CONTEXT_SIZE = 300_000;
const MAX_OUTPUT_TOKENS = 5_000;

export function WithNovaLiteConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class NovaLite extends Base {
    static readonly model = NOVALITE;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return NovaLite;
}
