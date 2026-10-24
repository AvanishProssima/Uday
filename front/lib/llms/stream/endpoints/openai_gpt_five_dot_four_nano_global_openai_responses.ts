import { WithUdayGptFiveDotFourNanoConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_four_nano";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_nano_global_openai_responses";

export class UdayOpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream extends WithUdayGptFiveDotFourNanoConfig(
  OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayOpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream
);
