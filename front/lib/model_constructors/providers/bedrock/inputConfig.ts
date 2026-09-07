import { inputConfigSchema } from "@app/lib/model_constructors/types/input/configuration";
import { z } from "zod";

// Bedrock models are served through the LiteLLM proxy via the Converse API.
// Conservative narrowing shared by every bedrock-family model: none-only
// reasoning (drop_params at the proxy would swallow unsupported params, but
// rejecting upfront keeps the contract explicit), no structured output
// (Converse has no json_schema output format), and no explicit cache key
// (Bedrock prompt caching is not part of the Converse contract here).
export const bedrockConfigSchema = inputConfigSchema.extend({
  reasoning: z.object({ effort: z.enum(["none"]) }).optional(),
  cacheKey: z.undefined(),
  outputFormat: z.undefined(),
});

export type BedrockInputConfig = z.infer<typeof bedrockConfigSchema>;
