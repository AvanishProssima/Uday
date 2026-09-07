import type { BaseEndpointConfiguration } from "@app/lib/model_constructors/configuration";
import { anthropicBaseConfigSchema } from "@app/lib/model_constructors/providers/anthropic/inputConfig";
import { temperatureSchema } from "@app/lib/model_constructors/types/input/configuration";
import { CLAUDE_SONNET_4_5_20250929 } from "@app/lib/model_constructors/types/models";

import { z } from "zod";

// Real model spec (AWS model card, verified 2026-09-07): 200k context, 64k
// max output. Served from ap-southeast-2 via the au. inference profile.
const CONTEXT_SIZE = 200_000;
// Bedrock card: reasoning supported without discrete levels; the 4.5 static
// config's "light" maps to the model_constructors vocabulary as "low".
const DEFAULT_REASONING_EFFORT = "low";
const MAX_OUTPUT_TOKENS = 64_000;

const baseConfig = anthropicBaseConfigSchema;

const configSchema = z.union([
  baseConfig.extend({
    reasoning: z
      .object({
        effort: z.enum(["low", "medium", "high"]),
      })
      .default({ effort: DEFAULT_REASONING_EFFORT }),
    forceTool: z.undefined(),
    // Reasoning requires temperature=1.
    temperature: z.literal(1).optional().default(1),
  }),
  baseConfig.extend({
    reasoning: z.object({ effort: z.literal("none") }),
    temperature: temperatureSchema.optional(),
  }),
]);

export type ClaudeSonnetFourDotFive = z.infer<typeof configSchema>;

// Mixin carrying shared config; runtime base differs per surface.
export function WithAnthropicClaudeSonnetFourDotFiveConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class AnthropicClaudeSonnetFourDotFive extends Base {
    declare ["constructor"]: BaseEndpointConfiguration<ClaudeSonnetFourDotFive>;

    static readonly model = CLAUDE_SONNET_4_5_20250929;

    static readonly configSchema: z.ZodType<
      ClaudeSonnetFourDotFive,
      z.ZodTypeDef,
      unknown
    > = configSchema;

    static readonly contextSize: number = CONTEXT_SIZE;
    static readonly maxOutputTokens: number = MAX_OUTPUT_TOKENS;
  }

  return AnthropicClaudeSonnetFourDotFive;
}
