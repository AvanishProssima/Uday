import { WithUdayFireworksMuseSparkOpenConfig } from "@app/lib/llms/providers/fireworks/models/muse_spark_open";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { FireworksMuseSparkOpenGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_muse_spark_open_global_fireworks";

export class UdayFireworksMuseSparkOpenGlobalFireworksStream extends WithUdayFireworksMuseSparkOpenConfig(
  FireworksMuseSparkOpenGlobalFireworksStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayFireworksMuseSparkOpenGlobalFireworksStream);
