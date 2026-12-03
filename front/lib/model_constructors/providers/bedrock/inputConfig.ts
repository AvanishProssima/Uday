import {
  inputConfigSchema,
  temperatureSchema,
} from "@app/lib/model_constructors/types/input/configuration";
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

// Schema for Bedrock models that reject an explicit temperature outright
// ("This model doesn't support the temperature field. Remove temperature and
// try again.", live 2026-12-04: ergo-1, kimi-k3, kimi-k3.1, mistral-large-2402
// through Converse). The value is dropped at parse time — both the platform's
// buildConfig and the test runner funnel through `configSchema.parse` — so no
// request carries it and the model default applies.
export const bedrockNoTemperatureConfigSchema = bedrockConfigSchema.extend({
  temperature: temperatureSchema
    .optional()
    .transform((t) => undefined as number | undefined),
});
