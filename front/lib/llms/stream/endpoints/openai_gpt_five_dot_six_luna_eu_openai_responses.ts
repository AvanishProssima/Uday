import { WithUdayGptFiveDotSixLunaConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_six_luna";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_luna_eu_openai_responses";

export class UdayOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream extends WithUdayGptFiveDotSixLunaConfig(
  OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream
);
