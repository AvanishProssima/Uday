import { inputConfigSchema } from "@app/lib/model_constructors/types/input/configuration";
import { z } from "zod";

// DeepSeek (deepseek-chat / V3) is a non-reasoning model served through the
// OpenAI chat-completions API. Only the `none` reasoning effort is supported;
// any other effort is rejected before the request. DeepSeek performs automatic
// context caching, so there is no explicit prompt-cache key.
// https://api-docs.deepseek.com/guides/kv_cache
export const deepseekConfigSchema = inputConfigSchema.extend({
  reasoning: z.object({ effort: z.enum(["none"]) }).optional(),
  cacheKey: z.undefined(),
});

export type DeepSeekInputConfig = z.infer<typeof deepseekConfigSchema>;
