import { WithUdayGptFiveDotSixTerraConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_six_terra";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_terra_global_openai_responses";

export class UdayOpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream extends WithUdayGptFiveDotSixTerraConfig(
  OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayOpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream
);
