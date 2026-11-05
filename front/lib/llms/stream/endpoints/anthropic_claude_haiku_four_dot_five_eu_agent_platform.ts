import { WithUdayClaudeHaikuFourDotFive } from "@app/lib/llms/providers/anthropic/models/claude_haiku_four_dot_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_haiku_four_dot_five_eu_agent_platform";

export class UdayAnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream extends WithUdayClaudeHaikuFourDotFive(
  AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream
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
  UdayAnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream
);
