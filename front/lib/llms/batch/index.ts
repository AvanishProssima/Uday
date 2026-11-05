import { UdayAnthropicClaudeSonnetFourDotSixGlobalAnthropicBatch } from "@app/lib/llms/batch/endpoints/anthropic_claude_sonnet_four_dot_six_global_anthropic";
import { UdayGoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioBatch } from "@app/lib/llms/batch/endpoints/google_gemini_3_1_flash_lite_global_google_ai_studio";
import { UdayGoogleGeminiThreeDotOneProGlobalGoogleAiStudioBatch } from "@app/lib/llms/batch/endpoints/google_gemini_3_1_pro_global_google_ai_studio";
import { UdayGoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioBatch } from "@app/lib/llms/batch/endpoints/google_gemini_3_5_flash_global_google_ai_studio";
import { UdayGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioBatch } from "@app/lib/llms/batch/endpoints/google_gemini_3_5_flash_lite_global_google_ai_studio";
import { UdayMistralMistralMedium35EuropeMistralBatch } from "@app/lib/llms/batch/endpoints/mistral_mistral_medium_3_5_eu_mistral";
import { UdayOpenAIGptFiveDotFiveEuropeOpenAIResponsesBatch } from "@app/lib/llms/batch/endpoints/openai_gpt_five_dot_five_eu_openai_responses";
import { UdayOpenAIGptFiveDotFiveGlobalOpenAIResponsesBatch } from "@app/lib/llms/batch/endpoints/openai_gpt_five_dot_five_global_openai_responses";
import { UdayOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesBatch } from "@app/lib/llms/batch/endpoints/openai_gpt_five_dot_six_luna_eu_openai_responses";
import { UdayOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesBatch } from "@app/lib/llms/batch/endpoints/openai_gpt_five_dot_six_luna_global_openai_responses";
import type { UdayBatchEndpointConstructor } from "@app/lib/llms/batch/uday_batch_endpoint";
import { isEndpointAvailable } from "@app/lib/llms/batch/utils/is_endpoint_available";
import type {
  EndpointConfig,
  Where,
  WorkspaceConfig,
} from "@app/lib/llms/types/filter";
import type { BatchEndpointId } from "@app/lib/model_constructors/batch";

export const UDAY_BATCH_ENDPOINTS = {
  [UdayAnthropicClaudeSonnetFourDotSixGlobalAnthropicBatch.id]:
    UdayAnthropicClaudeSonnetFourDotSixGlobalAnthropicBatch,
  [UdayGoogleGeminiThreeDotOneProGlobalGoogleAiStudioBatch.id]:
    UdayGoogleGeminiThreeDotOneProGlobalGoogleAiStudioBatch,
  [UdayGoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioBatch.id]:
    UdayGoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioBatch,
  [UdayGoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioBatch.id]:
    UdayGoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioBatch,
  [UdayGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioBatch.id]:
    UdayGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioBatch,
  [UdayOpenAIGptFiveDotFiveGlobalOpenAIResponsesBatch.id]:
    UdayOpenAIGptFiveDotFiveGlobalOpenAIResponsesBatch,
  [UdayOpenAIGptFiveDotFiveEuropeOpenAIResponsesBatch.id]:
    UdayOpenAIGptFiveDotFiveEuropeOpenAIResponsesBatch,
  [UdayOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesBatch.id]:
    UdayOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesBatch,
  [UdayOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesBatch.id]:
    UdayOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesBatch,
  [UdayMistralMistralMedium35EuropeMistralBatch.id]:
    UdayMistralMistralMedium35EuropeMistralBatch,
} as const satisfies Record<BatchEndpointId, UdayBatchEndpointConstructor>;

export function getBatchEndpoints(
  workspaceConfiguration: WorkspaceConfig,
  inputCondition: Where<EndpointConfig>
) {
  return Object.values(UDAY_BATCH_ENDPOINTS).filter((constructor) =>
    isEndpointAvailable(constructor, workspaceConfiguration, inputCondition)
  );
}
