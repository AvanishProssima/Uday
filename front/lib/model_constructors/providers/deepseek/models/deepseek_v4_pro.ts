import { deepseekConfigSchema } from "@app/lib/model_constructors/providers/deepseek/inputConfig";
import { DEEPSEEK_V4_PRO } from "@app/lib/model_constructors/types/models";

import type { z } from "zod";

// DeepSeek V4 Pro served via the LiteLLM proxy (Bedrock). The proxy currently
// routes deepseek-v4-pro to Bedrock's DeepSeek-R1 inference profile
// (us.deepseek.r1-v1:0) until Bedrock exposes a V4 Pro profile. R1 is a
// reasoning model that supports none/high/maximal reasoning and structured
// outputs via `response_format`, but to stay conservative and match the
// deepseek-chat contract (the only verified live DeepSeek-lab path), this
// schema mirrors deepseekConfigSchema: none-only reasoning, no
// `response_format`, automatic caching. Widen once a real V4 Pro Bedrock
// profile is verified.
//
// Note: this is distinct from the Fireworks-bound `WithDeepSeekDeepSeekV4ProConfig`
// in providers/fireworks/models/deepseek_v4_pro.ts, which serves V4 Pro via the
// Fireworks host (the existing default). The two coexist as alternate hosts.
const CONTEXT_SIZE = 1_000_000;
const MAX_OUTPUT_TOKENS = 64_000;

const configSchema = deepseekConfigSchema;

export type DeepSeekV4Pro = z.infer<typeof configSchema>;

// Mixin carrying shared config; runtime base is LiteLLMStream.
export function WithDeepSeekV4ProConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DeepSeekV4Pro extends Base {
    static readonly model = DEEPSEEK_V4_PRO;

    static readonly configSchema = configSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return DeepSeekV4Pro;
}
