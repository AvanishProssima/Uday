import { WithUdayMistralCodestralConfig } from "@app/lib/llms/providers/mistral/models/codestral";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { MistralCodestralEuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_codestral_eu_mistral";

export class UdayMistralCodestralEuropeMistralStream extends WithUdayMistralCodestralConfig(
  MistralCodestralEuropeMistralStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayMistralCodestralEuropeMistralStream);
