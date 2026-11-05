import { WithUdayGptFiveDotSixTerraConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_six_terra";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_terra_eu_openai_responses";

export class UdayOpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream extends WithUdayGptFiveDotSixTerraConfig(
  OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayOpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream
);
