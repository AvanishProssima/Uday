import { WithUdayClaudeSonnetFiveConfig } from "@app/lib/llms/providers/anthropic/models/claude_sonnet_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeSonnetFiveEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_five_eu_agent_platform";

export class UdayAnthropicClaudeSonnetFiveEuropeAgentPlatformStream extends WithUdayClaudeSonnetFiveConfig(
  AnthropicClaudeSonnetFiveEuropeAgentPlatformStream
) {
  static readonly endpointFilter = {
    or: [
      {
        featureFlags: { contains: "use_vertex_for_supported_models" as const },
      },
      { isCreditPriced: { eq: true } },
    ],
  };
}

defineUdayStreamEndpoint(
  UdayAnthropicClaudeSonnetFiveEuropeAgentPlatformStream
);
