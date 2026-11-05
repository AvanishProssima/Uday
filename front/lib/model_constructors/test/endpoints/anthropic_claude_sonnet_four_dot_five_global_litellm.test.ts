// @vitest-environment node

import { AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_five_global_litellm";
import { INPUT_CONFIGURATION_ERROR } from "@app/lib/model_constructors/test/cases";
import { runStreamEndpointTests } from "@app/lib/model_constructors/test/runner";
import type { StreamSetup } from "@app/lib/model_constructors/test/setup";

// Bedrock-hosted Claude Sonnet 4.5 via the LiteLLM proxy (au. inference
// profile). Case table mirrors the 4.6 sibling: same reasoning-effort union,
// same reasoning/temperature interaction, structured output supported.
// Live cases (null) only execute when RUN_LLM_TEST=true AND the LiteLLM
// proxy is reachable; the alias was live-probed 2026-09-07 (T1).
export const AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStreamSetup: StreamSetup =
  {
    createInstance: () =>
      new AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream({
        LITELLM_API_KEY: process.env.UDAY_MANAGED_LITELLM_API_KEY ?? "",
      }),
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
      "simple/no-tools/t-default/r-maximal": [INPUT_CONFIGURATION_ERROR],
      "simple/no-tools/t-0/r-default": null,
      "simple/no-tools/t-0/r-none": null,
      "simple/no-tools/t-0/r-low": null,
      "simple/no-tools/t-0/r-medium": null,
      "simple/no-tools/t-0/r-high": null,
      "simple/no-tools/t-0/r-maximal": [INPUT_CONFIGURATION_ERROR],
      "simple/no-tools/t-0.1/r-default": null,
      "simple/no-tools/t-0.1/r-none": null,
      "simple/no-tools/t-0.1/r-low": null,
      "simple/no-tools/t-0.1/r-medium": null,
      "simple/no-tools/t-0.1/r-high": null,
      "simple/no-tools/t-0.1/r-maximal": [INPUT_CONFIGURATION_ERROR],
      "simple/no-tools/t-1/r-default": null,
      "simple/no-tools/t-1/r-none": null,
      "simple/no-tools/t-1/r-low": null,
      "simple/no-tools/t-1/r-medium": null,
      "simple/no-tools/t-1/r-high": null,
      "simple/no-tools/t-1/r-maximal": [INPUT_CONFIGURATION_ERROR],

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

// NODE_ENV=test RUN_LLM_TEST=true npm run test -- --config lib/model_constructors/test/vite.config.js --bail 1 lib/model_constructors/test/endpoints/anthropic_claude_sonnet_four_dot_five_global_litellm.test.ts
runStreamEndpointTests(
  AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream,
  AnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStreamSetup
);
