import { WithUdayGptFiveDotFourMiniConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_four_mini";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_mini_global_openai_responses";

export class UdayOpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream extends WithUdayGptFiveDotFourMiniConfig(
  OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayOpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream
);
