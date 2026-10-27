import { WithDeepSeekChatConfig } from "@app/lib/model_constructors/providers/deepseek/models/deepseek_chat";
import { DsmlLiteLLMStream } from "@app/lib/model_constructors/stream/clients/dsml";
import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { DEEPSEEK_LAB } from "@app/lib/model_constructors/types/labs";
import { GLOBAL } from "@app/lib/model_constructors/types/regions";

// Bedrock-hosted DeepSeek Chat (V3) via the LiteLLM proxy. Same model id as the
// native deepseek-hosted endpoint, so both resolve for `{ model: { eq } }`;
// the host-preference tiebreaker decides which wins.
//
// Bedrock serves deepseek.v3.2 NATIVELY in ap-southeast-2 (verified
// 2026-08-11 via list-foundation-models — the R1 mapping this note once
// warned about was corrected in litellm/config.yaml then; deepseek-v3p2
// maps to the same Bedrock model).
export class DeepSeekDeepSeekChatGlobalLiteLLMStream extends WithDeepSeekChatConfig(
  DsmlLiteLLMStream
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
