import { deepseekConfigSchema } from "@app/lib/model_constructors/providers/deepseek/inputConfig";
import { DEEPSEEK_V3P2 } from "@app/lib/model_constructors/types/models";

import type { z } from "zod";

// DeepSeek V3.2 served via the LiteLLM proxy (Bedrock). The proxy currently
// routes deepseek-v3p2 to Bedrock's DeepSeek-R1 inference profile
// (us.deepseek.r1-v1:0) — a reasoning model — until Bedrock exposes a V3.x
// profile. R1 supports none/high/maximal reasoning and no `response_format`.
// Conservative config: mirror deepseek-chat's none-only contract for now (R1
// reasoning toggling is deferred until the alias maps to a real V3.x profile).
//
// https://api-docs.deepseek.com/ (deepseek-chat / V3)
const CONTEXT_SIZE = 64_000;
const MAX_OUTPUT_TOKENS = 8_192;

// Same contract as deepseekConfigSchema (none-only reasoning, no
// response_format, automatic caching). Kept as a distinct schema so it can
// diverge once a real Bedrock V3.x profile lands.
const configSchema = deepseekConfigSchema;

export type DeepSeekV3P2 = z.infer<typeof configSchema>;

// Mixin carrying shared config; runtime base is LiteLLMStream.
export function WithDeepSeekV3P2Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DeepSeekV3P2 extends Base {
    static readonly model = DEEPSEEK_V3P2;

    static readonly configSchema = configSchema;

    static readonly contextSize = CONTEXT_SIZE;
    static readonly maxOutputTokens = MAX_OUTPUT_TOKENS;
  }

  return DeepSeekV3P2;
}
