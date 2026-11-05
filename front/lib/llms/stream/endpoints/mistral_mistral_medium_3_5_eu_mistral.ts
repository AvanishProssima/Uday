import { WithUdayMistralMedium35Config } from "@app/lib/llms/providers/mistral/models/mistral_medium_3_5";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MistralMistralMedium35EuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_medium_3_5_eu_mistral";

export class UdayMistralMistralMedium35EuropeMistralStream extends WithUdayMistralMedium35Config(
  MistralMistralMedium35EuropeMistralStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMistralMistralMedium35EuropeMistralStream);
