import { WithUdayGptFiveDotSixSolConfig } from "@app/lib/llms/providers/openai/models/gpt_five_dot_six_sol";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_sol_global_openai_responses";

export class UdayOpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream extends WithUdayGptFiveDotSixSolConfig(
  OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayOpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream);
