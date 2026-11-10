import { WithUdayGoogleGeminiThreeDotFiveFlashConfig } from "@app/lib/llms/providers/google_ai_studio/models/gemini_3_5_flash";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_5_flash_global_agent_platform";

export class UdayGoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream extends WithUdayGoogleGeminiThreeDotFiveFlashConfig(
  GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayGoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream
);
