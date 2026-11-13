import { ZAI_GLM_5P3_MODEL_CONFIG } from "@app/types/assistant/models/zai";
import { describe, expect, it } from "vitest";

describe("UDAY Anant (Free) model config", () => {
  it("advertises high reasoning only (the GLM-5.3 schema has no low tier)", () => {
    expect(ZAI_GLM_5P3_MODEL_CONFIG.supportedReasoningEfforts.high).toBe(true);
    expect(ZAI_GLM_5P3_MODEL_CONFIG.supportedReasoningEfforts.light).toBe(
      false
    );
    expect(ZAI_GLM_5P3_MODEL_CONFIG.defaultReasoningEffort).toBe("high");
  });

  it("is available to every plan tier (no flag gate, not largeModel)", () => {
    expect(ZAI_GLM_5P3_MODEL_CONFIG.availableIfOneOf).toBeUndefined();
    expect(ZAI_GLM_5P3_MODEL_CONFIG.largeModel).toBe(false);
  });
});
