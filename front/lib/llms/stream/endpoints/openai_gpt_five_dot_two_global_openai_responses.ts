import { WithUdayGptFiveDotTwoConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_two";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotTwoGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_two_global_openai_responses";

export class UdayOpenAIGptFiveDotTwoGlobalOpenAIResponsesStream extends WithUdayGptFiveDotTwoConfig(
  OpenAIGptFiveDotTwoGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotTwoGlobalOpenAIResponsesStream);
