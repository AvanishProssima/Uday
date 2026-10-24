import { WithUdayNoopConfig } from "@app/lib/llms/providers/noop/models/noop";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { NoopNoopGlobalNoopStream } from "@app/lib/model_constructors/stream/endpoints/noop_noop_global_noop";

export class UdayNoopNoopGlobalNoopStream extends WithUdayNoopConfig(
  NoopNoopGlobalNoopStream
) {
  static readonly endpointFilter = {
    featureFlags: { contains: "noop_model_feature" as const },
  };
}

defineUdayStreamEndpoint(UdayNoopNoopGlobalNoopStream);
