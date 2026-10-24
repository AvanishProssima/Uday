import { WithUdayGptFiveMiniConfig } from "@app/lib/llms/providers/openai/models/gpt_five_mini";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveMiniEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_mini_eu_openai_responses";

export class UdayOpenAIGptFiveMiniEuropeOpenAIResponsesStream extends WithUdayGptFiveMiniConfig(
  OpenAIGptFiveMiniEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveMiniEuropeOpenAIResponsesStream);
