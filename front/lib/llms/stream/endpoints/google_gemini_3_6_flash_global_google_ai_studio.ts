import { WithUdayGoogleGeminiThreeDotSixFlashConfig } from "@app/lib/llms/providers/google_ai_studio/models/gemini_3_6_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_6_flash_global_google_ai_studio";

export class UdayGoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream extends WithUdayGoogleGeminiThreeDotSixFlashConfig(
  GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayGoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream
);
