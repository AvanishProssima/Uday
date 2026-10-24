import { WithUdayMistralSmallConfig } from "@app/lib/llms/providers/mistral/models/mistral_small";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MistralMistralSmallEuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_small_eu_mistral";

export class UdayMistralMistralSmallEuropeMistralStream extends WithUdayMistralSmallConfig(
  MistralMistralSmallEuropeMistralStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMistralMistralSmallEuropeMistralStream);
