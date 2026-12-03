import { FIREWORKS_SUPPORTED_REASONING_EFFORTS } from "@app/lib/model_constructors/providers/fireworks/reasoning_efforts";
import { inputConfigSchema } from "@app/lib/model_constructors/types/input/configuration";
import { z } from "zod";

// Widest Fireworks reasoning contract. Per-model schemas narrow it (and decide
// whether `temperature` passes through), so the client-level schema only needs
// to admit every effort some Fireworks model accepts.
export const fireworksConfigSchema = inputConfigSchema.extend({
  reasoning: z
    .object({
      effort: z.enum(FIREWORKS_SUPPORTED_REASONING_EFFORTS),
    })
    .optional(),
  // Fireworks has no explicit prompt-cache key.
  cacheKey: z.undefined(),
});

export type FireworksInputConfig = z.infer<typeof fireworksConfigSchema>;

// The default per-model reasoning contract for the 2026-12-03 lineup (12 of
// 17 configs): every effort through `high`, `low` the default, each sent
// straight through as `reasoning_effort` (`none` included — these models do
// honor disabling thinking). `kimi_k3.ts` and the thinking-only schema below
// deliberately differ (no `none` — thinking always on).
export const fireworksReasoningConfigSchema = fireworksConfigSchema.extend({
  reasoning: z
    .object({ effort: z.enum(["none", "low", "medium", "high"]) })
    .optional()
    .default({ effort: "low" }),
});

// Thinking-only models of the same lineup (GLM-5.3, GLM-5.3-Flash, Muse
// Spark, Inkling-2-Mini). Fireworks refuses to disable thinking for the first
// three ("… is a thinking-only model; disabling thinking
// (reasoning_effort='none') is not supported", live 2026-12-04); Inkling-2-Mini
// accepts `none` but reasons anyway. So there is no `none` tier — the same
// shape as `kimi_k3.ts`. Uday's `light` maps to `low` via
// `useNativeLightReasoning` on the legacy config.
export const fireworksThinkingOnlyReasoningConfigSchema =
  fireworksConfigSchema.extend({
    reasoning: z
      .object({ effort: z.enum(["low", "medium", "high"]) })
      .optional()
      .default({ effort: "low" }),
  });
