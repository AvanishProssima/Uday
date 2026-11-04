import {
  ZAI_GLM_5P3_MODEL_CONFIG,
  ZAI_GLM_5P3FLASH_MODEL_CONFIG,
} from "@app/types/assistant/models/zai";
import { describe, expect, it } from "vitest";

describe("Z.ai model configs", () => {
  it("GLM-5.3-flash maps `light` to native `low` reasoning (useNativeLightReasoning)", () => {
    // The flash tier has a native low thinking level (its constructor schema
    // accepts none/low/medium), so dust `light` must map to the native `low`
    // (kimi_k3 precedent). Without the flag, mapReasoningEffort sends `none`
    // and generation.ts injects the chain-of-thought meta prompt instead —
    // contradicting the advertised default effort.
    expect(ZAI_GLM_5P3FLASH_MODEL_CONFIG.useNativeLightReasoning).toBe(true);
    expect(ZAI_GLM_5P3FLASH_MODEL_CONFIG.defaultReasoningEffort).toBe("light");
    expect(ZAI_GLM_5P3FLASH_MODEL_CONFIG.supportedReasoningEfforts.light).toBe(
      true
    );
  });

  it("GLM-5.3 does not advertise light reasoning, so the native-light flag is moot", () => {
    expect(ZAI_GLM_5P3_MODEL_CONFIG.supportedReasoningEfforts.light).toBe(
      false
    );
  });
});
