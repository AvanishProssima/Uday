import { SUPPORTED_REGIONS } from "@app/types/region";
import { describe, expect, it } from "vitest";

import { SUPPORTED_MODEL_CONFIGS } from "./models";
import { ModelConfigurationSchema } from "./types";

const MODEL_CONFIG = {
  providerId: "openai",
  modelId: "custom-model-for-schema-test",
  displayName: "Custom model for schema test",
  contextSize: 1_000_000,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description: "Custom model for schema test.",
  shortDescription: "Custom model.",
  isLegacy: false,
  isLatest: true,
  generationTokensCount: 128_000,
  supportsVision: true,
  supportedReasoningEfforts: {
    none: true,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "medium",
  useNativeLightReasoning: true,
  supportsResponseFormat: true,
  supportsBatchProcessing: true,
  tokenizer: { type: "tiktoken", base: "r50k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": true,
  },
  availableIfOneOf: {
    featureFlag: "custom_model_feature",
  },
  customAvailableIf: {
    featureFlag: "custom_model_feature",
  },
};

describe("ModelConfigurationSchema", () => {
  it("preserves availability fields for custom models", () => {
    const result = ModelConfigurationSchema.parse(MODEL_CONFIG);

    expect(result.regionalAvailability).toEqual({
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": true,
    });
    expect(result.availableIfOneOf).toEqual({
      featureFlag: "custom_model_feature",
    });
    expect(result.customAvailableIf).toEqual({
      featureFlag: "custom_model_feature",
    });
  });

  it("rejects unknown availability feature flags", () => {
    expect(() =>
      ModelConfigurationSchema.parse({
        ...MODEL_CONFIG,
        availableIfOneOf: {
          featureFlag: "unknown_feature",
        },
      })
    ).toThrow();
  });
});

describe("regionalAvailability catalog lock (D6)", () => {
  // D6 mirrored us-central1's value into ap-southeast-2 for every catalog
  // entry so model availability is byte-identical before/after the REGION
  // flip (the regionalModelsOnly filter reads regionalAvailability[region]).
  // Key-set totality is compile-forced on the static catalog
  // (StaticModelConfigurationType); this locks the part the compiler cannot
  // check — the VALUE mirror (au === us) — against drift on model edits,
  // and covers custom (bucket) configs merged into SUPPORTED_MODEL_CONFIGS.
  it("every supported model carries exactly the union's regions, ap-southeast-2 mirroring us-central1", () => {
    expect(SUPPORTED_MODEL_CONFIGS.length).toBeGreaterThan(0);

    for (const m of SUPPORTED_MODEL_CONFIGS) {
      const keys = Object.keys(m.regionalAvailability).sort();
      expect(keys, `${m.providerId}:${m.modelId}`).toEqual(
        [...SUPPORTED_REGIONS].sort()
      );
      expect(
        m.regionalAvailability["ap-southeast-2"],
        `${m.providerId}:${m.modelId}`
      ).toBe(m.regionalAvailability["us-central1"]);
    }
  });
});
