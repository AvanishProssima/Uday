import { WithUdayErgo1Config } from "@app/lib/llms/providers/bedrock/models/ergo_1";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { BedrockErgo1GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ergo_1_global_litellm";

// Bedrock-hosted alternate for Ergo 1.
export class UdayBedrockErgo1GlobalLiteLLMStream extends WithUdayErgo1Config(
  BedrockErgo1GlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayBedrockErgo1GlobalLiteLLMStream);
