import { WithUdayGptFiveDotFiveConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotFiveGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_five_global_openai_responses";

export class UdayOpenAIGptFiveDotFiveGlobalOpenAIResponsesStream extends WithUdayGptFiveDotFiveConfig(
  OpenAIGptFiveDotFiveGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotFiveGlobalOpenAIResponsesStream);
