import { WithUdayFireworksMuseSparkOpenConfig } from "@app/lib/llms/providers/fireworks/models/muse_spark_open";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksMuseSparkOpen } from "@app/lib/model_constructors/stream/endpoints/fireworks_muse_spark_open";

export class UdayFireworksMuseSparkOpen extends WithUdayFireworksMuseSparkOpenConfig(
  FireworksMuseSparkOpen
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksMuseSparkOpen);
