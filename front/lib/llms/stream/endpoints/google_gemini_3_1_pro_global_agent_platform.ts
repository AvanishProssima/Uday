import { WithUdayGoogleGeminiThreeDotOneProConfig } from "@app/lib/llms/providers/google_ai_studio/models/gemini_3_1_pro";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { GoogleGeminiThreeDotOneProGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_1_pro_global_agent_platform";

export class UdayGoogleGeminiThreeDotOneProGlobalAgentPlatformStream extends WithUdayGoogleGeminiThreeDotOneProConfig(
  GoogleGeminiThreeDotOneProGlobalAgentPlatformStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayGoogleGeminiThreeDotOneProGlobalAgentPlatformStream
);
