import { WithUdayGptFiveDotSixLunaConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_six_luna";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_luna_global_openai_responses";

export class UdayOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream extends WithUdayGptFiveDotSixLunaConfig(
  OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(
  UdayOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream
);
