import { WithUdayGptFiveDotFiveConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotFiveEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_five_eu_openai_responses";

export class UdayOpenAIGptFiveDotFiveEuropeOpenAIResponsesStream extends WithUdayGptFiveDotFiveConfig(
  OpenAIGptFiveDotFiveEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotFiveEuropeOpenAIResponsesStream);
