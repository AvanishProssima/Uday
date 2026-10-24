import { WithUdayGptFiveDotFourConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_four";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotFourGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_global_openai_responses";

export class UdayOpenAIGptFiveDotFourGlobalOpenAIResponsesStream extends WithUdayGptFiveDotFourConfig(
  OpenAIGptFiveDotFourGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotFourGlobalOpenAIResponsesStream);
