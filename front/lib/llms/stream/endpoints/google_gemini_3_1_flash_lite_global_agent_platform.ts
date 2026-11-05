import { WithUdayGoogleGeminiThreeDotOneFlashLiteConfig } from "@app/lib/llms/providers/google_ai_studio/models/gemini_3_1_flash_lite";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_1_flash_lite_global_agent_platform";

export class UdayGoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream extends WithUdayGoogleGeminiThreeDotOneFlashLiteConfig(
  GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayGoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream
);
