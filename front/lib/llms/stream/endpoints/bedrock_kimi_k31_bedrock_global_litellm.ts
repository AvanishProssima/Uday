import { WithUdayKimiK31Config } from "@app/lib/llms/providers/bedrock/models/kimi_k31_bedrock";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockKimiK31BedrockGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k31_bedrock_global_litellm";

// Bedrock-hosted alternate for Kimi K3.1 (Bedrock).
export class UdayBedrockKimiK31BedrockGlobalLiteLLMStream extends WithUdayKimiK31Config(
  BedrockKimiK31BedrockGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockKimiK31BedrockGlobalLiteLLMStream);
