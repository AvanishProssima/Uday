import { WithDustClaudeFableFiveConfig } from "@app/lib/llms/providers/anthropic/models/claude_fable_five";
import { defineDustStreamEndpoint } from "@app/lib/llms/stream/dust_stream_endpoint";
import { AnthropicClaudeFableFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_fable_five_global_litellm";

// Bedrock-hosted alternate for Claude Fable 5. No `endpointFilter` — available
// to every workspace that can use the native endpoint; selection is by host
// preference (sort_endpoints.ts) + model eq, not by workspace gating.
export class DustAnthropicClaudeFableFiveGlobalLiteLLMStream extends WithDustClaudeFableFiveConfig(
  AnthropicClaudeFableFiveGlobalLiteLLMStream
) {
  static readonly endpointFilter = {};
}

defineDustStreamEndpoint(DustAnthropicClaudeFableFiveGlobalLiteLLMStream);
