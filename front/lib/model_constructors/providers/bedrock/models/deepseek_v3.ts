import { bedrockConfigSchema } from "@app/lib/model_constructors/providers/bedrock/inputConfig";
import { DEEPSEEK_V3 } from "@app/lib/model_constructors/types/models";

// Live-probed 2026-12-03 (Bedrock Converse OK). AWS model id: global.moonshotai.kimi-k3.
const CONTEXT_SIZE = 128_000;
const MAX_OUTPUT_TOKENS = 8_192;

export function WithDeepSeekV3Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DeepSeekV3 extends Base {
    static readonly model = DEEPSEEK_V3;

    static readonly configSchema = bedrockConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return DeepSeekV3;
}
