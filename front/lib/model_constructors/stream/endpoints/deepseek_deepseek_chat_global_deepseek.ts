import { WithDeepSeekChatConfig } from "@app/lib/model_constructors/providers/deepseek/models/deepseek_chat";
import { DeepSeekStream } from "@app/lib/model_constructors/stream/clients/deepseek";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

export class DeepSeekDeepSeekChatGlobalDeepseekStream extends WithDeepSeekChatConfig(
  DeepSeekStream
) {
  // https://api-docs.deepseek.com/quick_start/pricing (deepseek-chat / V3, USD per 1M tokens)
  static readonly tokenPricing = {
    cacheHit: 0.07,
    standardInput: 0.27,
    standardOutput: 1.1,
  };
  static readonly lab = DEEPSEEK_LAB;
  static readonly region = GLOBAL;
  static readonly id = this.buildId();
}
DeepSeekDeepSeekChatGlobalDeepseekStream satisfies StreamEndpointConstructor;
