import { WithUdayKimiK3Config } from "@app/lib/llms/providers/bedrock/models/kimi_k3_bedrock";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockKimiK3BedrockGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k3_bedrock_global_litellm";

// Bedrock-hosted alternate for Kimi K3 (Bedrock).
export class UdayBedrockKimiK3BedrockGlobalLiteLLMStream extends WithUdayKimiK3Config(
  BedrockKimiK3BedrockGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockKimiK3BedrockGlobalLiteLLMStream);
