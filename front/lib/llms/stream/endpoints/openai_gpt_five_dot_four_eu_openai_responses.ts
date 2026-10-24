import { WithUdayGptFiveDotFourConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_four";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotFourEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_eu_openai_responses";

export class UdayOpenAIGptFiveDotFourEuropeOpenAIResponsesStream extends WithUdayGptFiveDotFourConfig(
  OpenAIGptFiveDotFourEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotFourEuropeOpenAIResponsesStream);
