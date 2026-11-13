import type { StaticModelConfigurationType } from "@app/types/assistant/models/types";

// Z.ai coding-plan models, served by the direct Z.ai client. Visible to every
// workspace and every plan tier (largeModel: false + no availableIfOneOf):
// the platform serves them with the managed key (UDAY_MANAGED_ZAI_API_KEY)
// under the UDAY Anant (Free) brand — BYOK z_ai rows, where present, still
// take precedence for BYOK-plan workspaces.
// https://docs.z.ai/devpack/overview

export const ZAI_GLM_5P3_MODEL_ID = "glm-5p3";

export const ZAI_GLM_5P3_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "z_ai",
  modelMaker: "zai",
  modelId: ZAI_GLM_5P3_MODEL_ID,
  displayName: "UDAY Anant (Free)",
  contextSize: 1_000_000,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: false,
  description:
    "Uday Anant (Free): advanced coding and long-horizon agentic model with a 1M-token context, free on every plan.",
  shortDescription: "Free coding and agentic model (1M context).",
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
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": true,
  },
};
