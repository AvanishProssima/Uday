import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { NOVAMICRO } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-micro.html (verified 2026-09-07): amazon.nova-micro-v1:0 — 128_000 context, 5_000 max output.
const CONTEXT_SIZE = 128_000;
const MAX_OUTPUT_TOKENS = 5_000;

export function WithNovaMicroConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class NovaMicro extends Base {
    static readonly model = NOVAMICRO;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return NovaMicro;
}
