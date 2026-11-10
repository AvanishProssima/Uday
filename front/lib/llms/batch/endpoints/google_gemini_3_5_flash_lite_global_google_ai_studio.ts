import { defineUdayBatchEndpoint } from "@app/lib/llms/batch/uday_batch_endpoint";
import { GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioBatch } from "@app/lib/model_constructors/batch/endpoints/google_gemini_3_5_flash_lite_global_google_ai_studio";
import { GEMINI_3_5_FLASH_LITE_MODEL_CONFIG } from "@app/types/assistant/models/google_ai_studio";

export class UdayGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioBatch extends GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioBatch {
  static readonly endpointFilter = {};
  static readonly modelConfig = GEMINI_3_5_FLASH_LITE_MODEL_CONFIG;
}

defineUdayBatchEndpoint(
  UdayGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioBatch
);
