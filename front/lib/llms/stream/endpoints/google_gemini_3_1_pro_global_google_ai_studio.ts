import { WithUdayGoogleGeminiThreeDotOneProConfig } from "@app/lib/llms/providers/google_ai_studio/models/gemini_3_1_pro";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_1_pro_global_google_ai_studio";

export class UdayGoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream extends WithUdayGoogleGeminiThreeDotOneProConfig(
  GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayGoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream
);
