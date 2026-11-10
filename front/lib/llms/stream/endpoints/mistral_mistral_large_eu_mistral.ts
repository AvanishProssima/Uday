import { WithUdayMistralLargeConfig } from "@app/lib/llms/providers/mistral/models/mistral_large";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MistralMistralLargeEuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_large_eu_mistral";

export class UdayMistralMistralLargeEuropeMistralStream extends WithUdayMistralLargeConfig(
  MistralMistralLargeEuropeMistralStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMistralMistralLargeEuropeMistralStream);
