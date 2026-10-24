import { WithUdayDeepSeekChatConfig } from "@app/lib/llms/providers/deepseek/models/deepseek_chat";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekChatGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_litellm";

// Bedrock-hosted alternate for DeepSeek Chat (V3). No `endpointFilter` —
// available to every workspace that can use the native endpoint; selection is
// by host preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayDeepSeekDeepSeekChatGlobalLiteLLMStream extends WithUdayDeepSeekChatConfig(
  DeepSeekDeepSeekChatGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayDeepSeekDeepSeekChatGlobalLiteLLMStream);
