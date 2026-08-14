import { WithDustDeepSeekChatConfig } from "@app/lib/llms/providers/deepseek/models/deepseek_chat";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { DeepSeekDeepSeekChatGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_litellm";

// Bedrock-hosted alternate for DeepSeek Chat (V3). No `endpointFilter` —
// available to every workspace that can use the native endpoint; selection is
// by host preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustDeepSeekDeepSeekChatGlobalLiteLLMStream extends WithDustDeepSeekChatConfig(
  DeepSeekDeepSeekChatGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustDeepSeekDeepSeekChatGlobalLiteLLMStream);
