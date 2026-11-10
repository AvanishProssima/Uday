import { WithUdayGptFiveMiniConfig } from "@app/lib/llms/providers/openai/models/gpt_five_mini";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveMiniGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_mini_global_openai_responses";

export class UdayOpenAIGptFiveMiniGlobalOpenAIResponsesStream extends WithUdayGptFiveMiniConfig(
  OpenAIGptFiveMiniGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveMiniGlobalOpenAIResponsesStream);
