import { WithDeepSeekChatConfig } from "@app/lib/model_constructors/providers/deepseek/models/deepseek_chat";
import { LiteLLMStream } from "@app/lib/model_constructors/stream/clients/litellm";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted DeepSeek Chat (V3) via the LiteLLM proxy. Same model id as the
// native deepseek-hosted endpoint, so both resolve for `{ model: { eq } }`;
// the host-preference tiebreaker decides which wins.
//
// !! NOTE: as of writing, Bedrock exposes DeepSeek-R1 (us.deepseek.r1-v1:0) but
// not deepseek-chat/V3. The proxy alias in litellm/config.yaml currently maps
// deepseek-chat → R1, which is a *different* model. Verify a chat/V3 profile
// exists before relying on this endpoint, or drop it to keep deepseek-chat on
// the native host.
export class DeepSeekDeepSeekChatGlobalLiteLLMStream extends WithDeepSeekChatConfig(
  LiteLLMStream
) {
  // Bedrock on-demand rates for DeepSeek (USD per 1M tokens).
  // !! TODO(verify): confirm against the target AWS account/region.
  static readonly tokenPricing = {
    cacheHit: 0.07,
    standardInput: 0.27,
    standardOutput: 1.1,
  };

  static readonly lab = DEEPSEEK_LAB;
  static readonly region = GLOBAL;

  static readonly id = this.buildId();
}

DeepSeekDeepSeekChatGlobalLiteLLMStream satisfies StreamEndpointConstructor;
