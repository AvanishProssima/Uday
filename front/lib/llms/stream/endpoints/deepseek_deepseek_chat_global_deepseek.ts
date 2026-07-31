import { WithDustDeepSeekChatConfig } from "@app/lib/llms/providers/deepseek/models/deepseek_chat";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { DeepSeekDeepSeekChatGlobalDeepseekStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_deepseek";

export class DustDeepSeekDeepSeekChatGlobalDeepseekStream extends WithDustDeepSeekChatConfig(
  DeepSeekDeepSeekChatGlobalDeepseekStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustDeepSeekDeepSeekChatGlobalDeepseekStream);
