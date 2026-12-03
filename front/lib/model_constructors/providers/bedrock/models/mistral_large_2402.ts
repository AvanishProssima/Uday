import { bedrockNoTemperatureConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { MISTRALLARGE2402 } from "@app/lib/model_constructors/types/models";

// AWS model card https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-mistral-ai-mistral-large.html (verified 2026-09-07): mistral.mistral-large-2402-v1:0 — 32_000 context, 4_000 max output.
const CONTEXT_SIZE = 32_000;
const MAX_OUTPUT_TOKENS = 4_000;

export function WithMistralLarge2402Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class MistralLarge2402 extends Base {
    static readonly model = MISTRALLARGE2402;

    // This model rejects an explicit temperature outright (live 2026-12-04);
    // the schema drops it at parse time and the model default applies.
    static readonly configSchema = bedrockNoTemperatureConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return MistralLarge2402;
}
