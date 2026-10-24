import { WithUdayGptFiveDotOneConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_one";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotOneEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_one_eu_openai_responses";

export class UdayOpenAIGptFiveDotOneEuropeOpenAIResponsesStream extends WithUdayGptFiveDotOneConfig(
  OpenAIGptFiveDotOneEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotOneEuropeOpenAIResponsesStream);
