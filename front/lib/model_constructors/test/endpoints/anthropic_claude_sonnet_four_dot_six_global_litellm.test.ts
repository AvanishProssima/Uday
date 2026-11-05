// @vitest-environment node

import { AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_litellm";
import { INPUT_CONFIGURATION_ERROR } from "@app/lib/model_constructors/test/cases";
import { runStreamEndpointTests } from "@app/lib/model_constructors/test/runner";
import type { StreamSetup } from "@app/lib/model_constructors/test/setup";

// Bedrock-hosted Claude Sonnet 4.6 via the LiteLLM proxy. The per-model config
// mixin (WithAnthropicClaudeSonnetFourDotSixConfig) is reused unchanged from
// the native endpoint, so the config-schema behavior matches
// anthropic_claude_sonnet_four_dot_six_global_anthropic exactly. The cases
// below mirror that setup 1:1.
//
// Live cases (null) only execute when RUN_LLM_TEST=true AND the LiteLLM proxy
// sidecar is reachable (LITELLM_BASE_URL) with valid AWS creds. Without those,
// the suite loads but skips execution — see lib/model_constructors/test/runner.
export const AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStreamSetup: StreamSetup =
  {
    createInstance: () =>
      new AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream({
        LITELLM_API_KEY: process.env.UDAY_MANAGED_LITELLM_API_KEY ?? "",
      }),
    // `null` runs the case with its default checkers; a checker array overrides
    // them. Every case always runs.
    tests: {
      // Minimal reasoning effort is not supported by the model.
      "simple/no-tools/t-default/r-minimal": [INPUT_CONFIGURATION_ERROR],
      "simple/no-tools/t-0/r-minimal": [INPUT_CONFIGURATION_ERROR],
      "simple/no-tools/t-0.1/r-minimal": [INPUT_CONFIGURATION_ERROR],
      "simple/no-tools/t-1/r-minimal": [INPUT_CONFIGURATION_ERROR],
      // When forcing tool use, reasoning must be set to none.
      "calc/calc/t-default/r-default/force-tool": [INPUT_CONFIGURATION_ERROR],

      "simple/no-tools/t-default/r-default": null,
      "simple/no-tools/t-default/r-none": null,
      "simple/no-tools/t-default/r-low": null,
      "simple/no-tools/t-default/r-medium": null,
      "simple/no-tools/t-default/r-high": null,
      "simple/no-tools/t-default/r-maximal": null,
      "simple/no-tools/t-0/r-default": null,
      "simple/no-tools/t-0/r-none": null,
      "simple/no-tools/t-0/r-low": null,
      "simple/no-tools/t-0/r-medium": null,
      "simple/no-tools/t-0/r-high": null,
      "simple/no-tools/t-0/r-maximal": null,
      "simple/no-tools/t-0.1/r-default": null,
      "simple/no-tools/t-0.1/r-none": null,
      "simple/no-tools/t-0.1/r-low": null,
      "simple/no-tools/t-0.1/r-medium": null,
      "simple/no-tools/t-0.1/r-high": null,
      "simple/no-tools/t-0.1/r-maximal": null,
      "simple/no-tools/t-1/r-default": null,
      "simple/no-tools/t-1/r-none": null,
      "simple/no-tools/t-1/r-low": null,
      "simple/no-tools/t-1/r-medium": null,
      "simple/no-tools/t-1/r-high": null,
      "simple/no-tools/t-1/r-maximal": null,

      "calc/calc/t-default/r-medium": null,
      "calc/calc/t-0.1/r-default": null,
      "calc/calc/t-0.1/r-medium": null,

      "calc/calc/t-default/r-default/force-tool-default": null,
      "calc/calc/t-default/r-none/force-tool": null,

      "reasoning/no-tools/t-default/r-none": null,
      "reasoning/no-tools/t-default/r-low": null,

      "output-format/json-schema/t-default/r-none": null,
      "output-format/json-schema/t-default/r-high": null,

      "following/no-tools/t-default/r-default": null,

      "cache/no-tools/t-default/r-default": null,
    },
  };

// NODE_ENV=test RUN_LLM_TEST=true npm run test -- --config lib/model_constructors/test/vite.config.js --bail 1 lib/model_constructors/test/endpoints/anthropic_claude_sonnet_four_dot_six_global_litellm.test.ts
runStreamEndpointTests(
  AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream,
  AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStreamSetup
);
