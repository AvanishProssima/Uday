import { WithUdayGptFiveConfig } from "@app/lib/llms/providers/openai/models/gpt_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_global_openai_responses";

export class UdayOpenAIGptFiveGlobalOpenAIResponsesStream extends WithUdayGptFiveConfig(
  OpenAIGptFiveGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveGlobalOpenAIResponsesStream);
