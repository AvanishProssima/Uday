import { WithUdayGptFiveNanoConfig } from "@app/lib/llms/providers/openai/models/gpt_five_nano";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveNanoGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_nano_global_openai_responses";

export class UdayOpenAIGptFiveNanoGlobalOpenAIResponsesStream extends WithUdayGptFiveNanoConfig(
  OpenAIGptFiveNanoGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveNanoGlobalOpenAIResponsesStream);
