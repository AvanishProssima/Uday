import { deepseekConfigSchema } from "@app/lib/model_constructors/providers/deepseek/inputConfig";
import { DEEPSEEK_V3P2 } from "@app/lib/model_constructors/types/models";

import type { z } from "zod";

// DeepSeek V3.2 served via the LiteLLM proxy (Bedrock). litellm/config.yaml
// maps deepseek-v3p2 to bedrock/deepseek.v3.2 — the actual V3.2 chat model,
// NATIVE to ap-southeast-2 (verified against list-foundation-models
// 2026-08-11; an earlier revision of this comment described the R1 mapping
// that existed before the catalog verification). deepseek-chat maps to the
// same Bedrock model, so this endpoint mirrors deepseek-chat's none-only
// reasoning contract (no reasoning toggling, no `response_format`,
// automatic caching).
//
// https://api-docs.deepseek.com/ (deepseek-chat / V3)
const CONTEXT_SIZE = 64_000;
const MAX_OUTPUT_TOKENS = 8_192;

// Same contract as deepseekConfigSchema (none-only reasoning, no
// response_format, automatic caching). Kept as a distinct schema so the
// Bedrock-hosted endpoint can diverge from the native one if Bedrock's
// V3.2 parity ever does.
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
