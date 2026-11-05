import { WithUdayGrok45Config } from "@app/lib/llms/providers/xai/models/grok_four_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { XaiGrokFourDotFiveGlobalXaiStream } from "@app/lib/model_constructors/stream/endpoints/xai_grok_four_dot_five_global_xai";

export class UdayXaiGrokFourDotFiveGlobalXaiStream extends WithUdayGrok45Config(
  XaiGrokFourDotFiveGlobalXaiStream
) {
  static readonly endpointFilter = {
    featureFlags: { contains: "xai_feature" as const },
  };
}

defineUdayStreamEndpoint(UdayXaiGrokFourDotFiveGlobalXaiStream);
