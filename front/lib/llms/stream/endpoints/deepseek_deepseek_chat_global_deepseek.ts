import { WithUdayDeepSeekChatConfig } from "@app/lib/llms/providers/deepseek/models/deepseek_chat";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { DeepSeekDeepSeekChatGlobalDeepseekStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_deepseek";

export class UdayDeepSeekDeepSeekChatGlobalDeepseekStream extends WithUdayDeepSeekChatConfig(
  DeepSeekDeepSeekChatGlobalDeepseekStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayDeepSeekDeepSeekChatGlobalDeepseekStream);
