import { CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG } from "@app/types/assistant/models/anthropic";
import { DEEPSEEK_CHAT_MODEL_CONFIG } from "@app/types/assistant/models/deepseek";
import {
  GEMINI_3_1_FLASH_LITE_MODEL_CONFIG,
  GEMINI_3_1_PRO_MODEL_CONFIG,
} from "@app/types/assistant/models/google_ai_studio";
import {
  MISTRAL_MEDIUM_3_5_MODEL_CONFIG,
  MISTRAL_SMALL_MODEL_CONFIG,
} from "@app/types/assistant/models/mistral";
import {
  GPT_5_5_MODEL_CONFIG,
  GPT_5_6_LUNA_MODEL_CONFIG,
} from "@app/types/assistant/models/openai";
import type { ModelConfigurationType } from "@app/types/assistant/models/types";
import {
  GROK_3_MINI_MODEL_CONFIG,
  GROK_4_5_MODEL_CONFIG,
} from "@app/types/assistant/models/xai";

// includes options for users who are on cost_efficient caps
export const PREFERRED_LARGE_MODEL_CONFIGS: ModelConfigurationType[] = [
  // In this deployment Anthropic models are unreachable through the LiteLLM
  // proxy until the Bedrock Marketplace binding lands (#191), so DeepSeek —
  // proven live through the proxy — is the preferred default; Sonnet 4.6
  // stays second (it also serves the cost_effective-cap pick when reachable).
  DEEPSEEK_CHAT_MODEL_CONFIG,
  CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG,
  GPT_5_5_MODEL_CONFIG,
  GPT_5_6_LUNA_MODEL_CONFIG,
  GEMINI_3_1_PRO_MODEL_CONFIG,
  GEMINI_3_1_FLASH_LITE_MODEL_CONFIG,
  MISTRAL_MEDIUM_3_5_MODEL_CONFIG,
  MISTRAL_SMALL_MODEL_CONFIG,
  GROK_4_5_MODEL_CONFIG,
  GROK_3_MINI_MODEL_CONFIG,
];

export function pickPreferredLargeModel<
  T extends Pick<ModelConfigurationType, "modelId" | "largeModel">,
>(models: T[]): T {
  for (const preferred of PREFERRED_LARGE_MODEL_CONFIGS) {
    const match = models.find((m) => m.modelId === preferred.modelId);
    if (match) {
      return match;
    }
  }

  return (
    models.find((m) => m.largeModel) ??
    models[0] ??
    CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG
  );
}
