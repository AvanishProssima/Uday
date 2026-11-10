import { WithUdayGptFiveDotTwoConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_two";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotTwoEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_two_eu_openai_responses";

export class UdayOpenAIGptFiveDotTwoEuropeOpenAIResponsesStream extends WithUdayGptFiveDotTwoConfig(
  OpenAIGptFiveDotTwoEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotTwoEuropeOpenAIResponsesStream);
