import { WithUdayGptFiveDotOneConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_one";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotOneGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_one_global_openai_responses";

export class UdayOpenAIGptFiveDotOneGlobalOpenAIResponsesStream extends WithUdayGptFiveDotOneConfig(
  OpenAIGptFiveDotOneGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotOneGlobalOpenAIResponsesStream);
