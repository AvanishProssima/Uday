// @vitest-environment node

// Provider-aware endpoint selection (the glm-5p3 class of collisions): two
// catalog configs share one bare router model id (`glm-5p3` — Z.ai direct and
// Fireworks). Bare-id selection alone always lands on the registry's first
// entry (Z.ai), so a config carrying providerId `fireworks` must pin the
// host, or the Fireworks endpoint is unreachable and Z.ai's stricter
// reasoning schema (none|high|maximal) rejects the config's light/medium
// efforts at request build time.

import {
  selectEndpointForModelConfig,
  selectPreferredStreamEndpointForWorkspace,
} from "@app/lib/api/llm/selectPreferredEndpointForWorkspace";
import { Authenticator } from "@app/lib/auth";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { KIMIK2P5_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";
import { DEEPSEEK_CHAT_MODEL_CONFIG } from "@app/types/assistant/models/deepseek";
import { FIREWORKS_GLM5P3_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";
import { ZAI_GLM_5P3_MODEL_CONFIG } from "@app/types/assistant/models/zai";
import { beforeEach, describe, expect, it } from "vitest";

describe("selectEndpointForModelConfig — provider/host pinning", () => {
  let adminAuth: Authenticator;

  beforeEach(async () => {
    const workspace = await WorkspaceFactory.basic();
    adminAuth = await Authenticator.internalAdminForWorkspace(workspace.sId);
  });

  it("bare-id selection alone shadows Fireworks GLM-5.3 behind Z.ai", async () => {
    // Documents the collision this pinning exists to fix: with no host pin,
    // the registry order (Z.ai first) wins for the shared bare id.
    const endpoint = await selectPreferredStreamEndpointForWorkspace(
      adminAuth,
      {
        model: { eq: "glm-5p3" },
      }
    );
    expect(endpoint?.host).toBe("z_ai");
  });

  it("a fireworks-provider config resolves to the fireworks host", async () => {
    const endpoint = await selectEndpointForModelConfig(adminAuth, {
      providerId: FIREWORKS_GLM5P3_MODEL_CONFIG.providerId,
      modelId: FIREWORKS_GLM5P3_MODEL_CONFIG.modelId,
    });
    expect(endpoint?.host).toBe("fireworks");
    expect(endpoint?.model).toBe("glm-5p3");
  });

  it("a zai-provider config resolves to the z_ai host", async () => {
    const endpoint = await selectEndpointForModelConfig(adminAuth, {
      providerId: ZAI_GLM_5P3_MODEL_CONFIG.providerId,
      modelId: ZAI_GLM_5P3_MODEL_CONFIG.modelId,
    });
    expect(endpoint?.host).toBe("z_ai");
    expect(endpoint?.model).toBe("glm-5p3");
  });

  it("bedrock provider pins the litellm host", async () => {
    const endpoint = await selectEndpointForModelConfig(adminAuth, {
      providerId: KIMIK2P5_MODEL_CONFIG.providerId,
      modelId: KIMIK2P5_MODEL_CONFIG.modelId,
    });
    expect(endpoint?.host).toBe("litellm");
  });

  it("a provider without a host mapping falls back to bare-id selection", async () => {
    const endpoint = await selectEndpointForModelConfig(adminAuth, {
      providerId: DEEPSEEK_CHAT_MODEL_CONFIG.providerId,
      modelId: DEEPSEEK_CHAT_MODEL_CONFIG.modelId,
    });
    expect(endpoint).not.toBeNull();
    // deepseek-chat rides deepseek (native) + litellm; unpinned, the sort
    // decides — assert only that selection still resolves.
    expect(["deepseek", "litellm"]).toContain(endpoint?.host);
  });

  it("an unknown model id yields null", async () => {
    const endpoint = await selectEndpointForModelConfig(adminAuth, {
      providerId: "fireworks",
      modelId: "accounts/fireworks/models/not-a-model",
    });
    expect(endpoint).toBeNull();
  });
});
