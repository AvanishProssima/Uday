// @vitest-environment node

import { DeepSeekDeepSeekV4ProGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v4_pro_global_litellm";
import { INPUT_CONFIGURATION_ERROR } from "@app/lib/model_constructors/test/cases";
import { runStreamEndpointTests } from "@app/lib/model_constructors/test/runner";
import type { StreamSetup } from "@app/lib/model_constructors/test/setup";

// Bedrock-hosted DeepSeek V4 Pro via the LiteLLM proxy. The per-model config
// mixin (WithDeepSeekV4ProConfig) reuses deepseekConfigSchema, so the
// config-schema behavior (none-only reasoning, no response_format, automatic
// caching) matches deepseek_deepseek_chat_global_deepseek exactly.
//
// !! NOTE: Bedrock currently exposes DeepSeek-R1, not V4 Pro — the proxy alias
// maps deepseek-v4-pro → R1 (a different model). The config-schema rejections
// below still hold (they're Dust-side, pre-request), but live responses may
// differ from V4 Pro until a V4 Pro Bedrock profile exists.
//
// Live cases (null) only execute when RUN_LLM_TEST=true AND the LiteLLM proxy
// sidecar is reachable (LITELLM_BASE_URL) with valid AWS creds.
export const DeepSeekDeepSeekV4ProGlobalLiteLLMStreamSetup: StreamSetup = {
  createInstance: () =>
    new DeepSeekDeepSeekV4ProGlobalLiteLLMStream({
      LITELLM_API_KEY: process.env.DUST_MANAGED_LITELLM_API_KEY ?? "",
    }),
  tests: {
    "simple/no-tools/t-default/r-default": null,
    "simple/no-tools/t-default/r-none": null,
    "simple/no-tools/t-default/r-minimal": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-default/r-low": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-default/r-medium": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-default/r-high": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-default/r-maximal": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0/r-default": null,
    "simple/no-tools/t-0/r-none": null,
    "simple/no-tools/t-0/r-minimal": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0/r-low": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0/r-medium": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0/r-high": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0/r-maximal": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0.1/r-default": null,
    "simple/no-tools/t-0.1/r-none": null,
    "simple/no-tools/t-0.1/r-minimal": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0.1/r-low": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0.1/r-medium": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0.1/r-high": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-0.1/r-maximal": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-1/r-default": null,
    "simple/no-tools/t-1/r-none": null,
    "simple/no-tools/t-1/r-minimal": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-1/r-low": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-1/r-medium": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-1/r-high": [INPUT_CONFIGURATION_ERROR],
    "simple/no-tools/t-1/r-maximal": [INPUT_CONFIGURATION_ERROR],

    "calc/calc/t-default/r-medium": [INPUT_CONFIGURATION_ERROR],
    "calc/calc/t-0.1/r-default": null,
    "calc/calc/t-0.1/r-medium": [INPUT_CONFIGURATION_ERROR],

    "calc/calc/t-default/r-default/force-tool-default": null,
    "calc/calc/t-default/r-default/force-tool": null,
    "calc/calc/t-default/r-none/force-tool": null,

    "reasoning/no-tools/t-default/r-none": null,
    "reasoning/no-tools/t-default/r-low": [INPUT_CONFIGURATION_ERROR],

    "output-format/json-schema/t-default/r-none": [INPUT_CONFIGURATION_ERROR],
    "output-format/json-schema/t-default/r-high": [INPUT_CONFIGURATION_ERROR],

    "following/no-tools/t-default/r-default": null,

    "cache/no-tools/t-default/r-default": null,
  },
};

// NODE_ENV=test RUN_LLM_TEST=true npm run test -- --config lib/model_constructors/test/vite.config.js --bail 1 lib/model_constructors/test/endpoints/deepseek_deepseek_v4_pro_global_litellm.test.ts
runStreamEndpointTests(
  DeepSeekDeepSeekV4ProGlobalLiteLLMStream,
  DeepSeekDeepSeekV4ProGlobalLiteLLMStreamSetup
);
