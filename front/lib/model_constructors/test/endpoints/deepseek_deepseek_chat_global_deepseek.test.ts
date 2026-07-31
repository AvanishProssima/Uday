// @vitest-environment node

import { DeepSeekDeepSeekChatGlobalDeepseekStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_deepseek";
import { runStreamEndpointTests } from "@app/lib/model_constructors/test/runner";
import type { StreamSetup } from "@app/lib/model_constructors/test/setup";

// Minimal single-call verification of the native DeepSeek (deepseek-chat / V3)
// endpoint against the live DeepSeek API.
export const DeepSeekDeepSeekChatGlobalDeepseekStreamSetup: StreamSetup = {
  createInstance: () =>
    new DeepSeekDeepSeekChatGlobalDeepseekStream({
      DEEPSEEK_API_KEY: process.env.DUST_MANAGED_DEEPSEEK_API_KEY ?? "",
    }),
  tests: {
    "simple/no-tools/t-default/r-default": null,
  },
};

// NODE_ENV=test RUN_LLM_TEST=true npm run test -- --config lib/model_constructors/test/vite.config.js lib/model_constructors/test/endpoints/deepseek_deepseek_chat_global_deepseek.test.ts
runStreamEndpointTests(
  DeepSeekDeepSeekChatGlobalDeepseekStream,
  DeepSeekDeepSeekChatGlobalDeepseekStreamSetup
);
