import { WithUdayGptFiveNanoConfig } from "@app/lib/llms/providers/openai/models/gpt_five_nano";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveNanoEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_nano_eu_openai_responses";

export class UdayOpenAIGptFiveNanoEuropeOpenAIResponsesStream extends WithUdayGptFiveNanoConfig(
  OpenAIGptFiveNanoEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveNanoEuropeOpenAIResponsesStream);
