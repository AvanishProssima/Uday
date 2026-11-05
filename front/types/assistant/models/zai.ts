import type { StaticModelConfigurationType } from "@app/types/assistant/models/types";

// Z.ai coding-plan models, served by the direct Z.ai client. Visibility is
// BYOK-gated (plan.isByok + a stored healthy z_ai key + provider whitelist),
// so no availableIfOneOf here.
// https://docs.z.ai/devpack/overview

export const ZAI_GLM_5P3_MODEL_ID = "glm-5p3";

export const ZAI_GLM_5P3_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "z_ai",
  modelMaker: "zai",
  modelId: ZAI_GLM_5P3_MODEL_ID,
  displayName: "GLM-5.3",
  contextSize: 1_000_000,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "Z.ai's GLM-5.3 flagship with advanced coding and long-horizon agentic capabilities (1M context, via your Z.ai coding plan).",
  shortDescription: "GLM-5.3 for coding and agentic tasks.",
  isLegacy: false,
  isLatest: true,
  generationTokensCount: 131_072,
  supportsVision: false,
  supportedReasoningEfforts: {
    none: false,
    light: false,
    medium: false,
    high: true,
  },
  defaultReasoningEffort: "high",
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  // Hidden until rollout (#400): the feature flag is the off-switch for
  // workspaces that have not connected a Z.ai key (default off everywhere).
  availableIfOneOf: {
    featureFlag: "z_ai_byok_feature",
  },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": true,
  },
};

export const ZAI_GLM_5P3FLASH_MODEL_ID = "glm-5p3-flash";

export const ZAI_GLM_5P3FLASH_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "z_ai",
  modelMaker: "zai",
  modelId: ZAI_GLM_5P3FLASH_MODEL_ID,
  displayName: "GLM-5.3 Flash",
  contextSize: 1_000_000,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: false,
  description:
    "Z.ai's GLM-5.3-flash fast tier for high-throughput coding and agentic tasks (1M context, via your Z.ai coding plan).",
  shortDescription: "GLM-5.3 Flash fast tier.",
  isLegacy: false,
  isLatest: true,
  generationTokensCount: 131_072,
  supportsVision: false,
  supportedReasoningEfforts: {
    none: true,
    light: true,
    medium: true,
    high: false,
  },
  defaultReasoningEffort: "light",
  // The flash tier has a native low thinking level (its schema accepts
  // none/low/medium), so dust `light` maps to native `low` rather than the
  // chain-of-thought meta prompt (the kimi_k3 precedent).
  useNativeLightReasoning: true,
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  // Hidden until rollout (#400): the feature flag is the off-switch for
  // workspaces that have not connected a Z.ai key (default off everywhere).
  availableIfOneOf: {
    featureFlag: "z_ai_byok_feature",
  },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": true,
  },
};
