import { WithUdayGptFiveConfig } from "@app/lib/llms/providers/openai/models/gpt_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_eu_openai_responses";

export class UdayOpenAIGptFiveEuropeOpenAIResponsesStream extends WithUdayGptFiveConfig(
  OpenAIGptFiveEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveEuropeOpenAIResponsesStream);
