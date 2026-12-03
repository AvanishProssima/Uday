import { bedrockNoTemperatureConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { ERGO1 } from "@app/lib/model_constructors/types/models";

// Live-probed 2026-12-03 (Bedrock Converse OK). AWS model id: global.amazon.ergo-1.0.
const CONTEXT_SIZE = 128_000;
const MAX_OUTPUT_TOKENS = 8_192;

export function WithErgo1Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class Ergo1 extends Base {
    static readonly model = ERGO1;

    // This model rejects an explicit temperature outright (live 2026-12-04);
    // the schema drops it at parse time and the model default applies.
    static readonly configSchema = bedrockNoTemperatureConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return Ergo1;
}
