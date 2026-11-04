// @vitest-environment node

import { ZAiGlmFiveDotThreeGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_z_ai";
import { ZAiGlmFiveDotThreeFlashGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3flash_global_z_ai";
import { describe, expect, it } from "vitest";

describe("ZAiStream", () => {
  it("sends the max_tokens output cap on the wire (Z.ai ignores max_completion_tokens)", () => {
    const endpoint = new ZAiGlmFiveDotThreeGlobalZaiStream({
      ZAI_API_KEY: "test",
    });

    const payload = endpoint.buildRequestPayload(
      {
        conversation: {
          system: [],
          messages: [
            {
              role: "user",
              type: "text",
              content: { value: "ping" },
            },
          ],
        },
      },
      ZAiGlmFiveDotThreeGlobalZaiStream.configSchema.parse({})
    );

    expect(payload.max_tokens).toBe(131_072);
    expect(payload.stream).toBe(true);
    expect(payload.stream_options).toEqual({ include_usage: true });
    expect(payload.model).toBe("glm-5.3");
  });

  it("caps the flash endpoint at its declared output ceiling", () => {
    const endpoint = new ZAiGlmFiveDotThreeFlashGlobalZaiStream({
      ZAI_API_KEY: "test",
    });

    const payload = endpoint.buildRequestPayload(
      {
        conversation: {
          system: [],
          messages: [
            {
              role: "user",
              type: "text",
              content: { value: "ping" },
            },
          ],
        },
      },
      ZAiGlmFiveDotThreeFlashGlobalZaiStream.configSchema.parse({})
    );

    expect(payload.max_tokens).toBe(131_072);
    expect(payload.model).toBe("glm-5.3-flash");
  });
});
