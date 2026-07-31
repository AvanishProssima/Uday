import { deepseekConfigSchema } from "@app/lib/model_constructors/providers/deepseek/inputConfig";
import { DEEPSEEK_CHAT } from "@app/lib/model_constructors/types/models";

// https://api-docs.deepseek.com/ (deepseek-chat / V3: 64k context, 8k max output)
const CONTEXT_SIZE = 64_000;
const MAX_OUTPUT_TOKENS = 8_192;

export function WithDeepSeekChatConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DeepSeekChat extends Base {
    static readonly model = DEEPSEEK_CHAT;

    static readonly configSchema = deepseekConfigSchema;

    static readonly contextSize = CONTEXT_SIZE;

    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return DeepSeekChat;
}
