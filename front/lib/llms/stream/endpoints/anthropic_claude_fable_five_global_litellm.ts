import { WithUdayClaudeFableFiveConfig } from "@app/lib/llms/providers/anthropic/models/claude_fable_five";
import { defineUdayStreamEndpoint } from "@app/lib/llms/stream/uday_stream_endpoint";
import { AnthropicClaudeFableFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_fable_five_global_litellm";

// Bedrock-hosted alternate for Claude Fable 5. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class UdayAnthropicClaudeFableFiveGlobalLiteLLMStream extends WithUdayClaudeFableFiveConfig(
  AnthropicClaudeFableFiveGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineUdayStreamEndpoint(UdayAnthropicClaudeFableFiveGlobalLiteLLMStream);
