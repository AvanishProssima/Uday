import { WithUdayDeepSeekV3Config } from "@app/lib/llms/providers/bedrock/models/deepseek_v3";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockDeepSeekV3GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_deepseek_v3_global_litellm";

// Bedrock-hosted alternate for DeepSeek V3.
export class UdayBedrockDeepSeekV3GlobalLiteLLMStream extends WithUdayDeepSeekV3Config(
  BedrockDeepSeekV3GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockDeepSeekV3GlobalLiteLLMStream);
