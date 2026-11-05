import { getLlmCredentials } from "@app/lib/api/provider_credentials";
import { createResourceTest } from "@app/tests/utils/generic_resource_tests";
import { ProviderCredentialFactory } from "@app/tests/utils/ProviderCredentialFactory";
import { Ok } from "@app/types/shared/result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetCredentials = vi.fn();

vi.mock("@app/types/oauth/oauth_api", async (importOriginal) => {
  const actual = (await importOriginal()) as object;
  return {
    ...actual,
    OAuthAPI: vi.fn().mockImplementation(function () {
      return {
        getCredentials: mockGetCredentials,
      };
    }),
  };
});

const BASE_VARIABLES = {
  OPENAI_BASE_URL: "",
  OPENAI_USE_EU_ENDPOINT: "false",
};

// Overlay semantics: BYOK workspaces keep the platform-managed key floor
// (empty strings in the test env — no UDAY_MANAGED_* staged) with customer
// keys overriding per provider.
const UDAY_MANAGED_FLOOR = {
  ANTHROPIC_API_KEY: "",
  OPENAI_API_KEY: "",
  GOOGLE_AI_STUDIO_API_KEY: "",
  DEEPSEEK_API_KEY: "",
  ZAI_API_KEY: "",
  AZURE_OPENAI_API_KEY: "",
  AZURE_OPENAI_ENDPOINT: "",
  MISTRAL_API_KEY: "",
  TEXTSYNTH_API_KEY: "",
  FIREWORKS_API_KEY: "",
  XAI_API_KEY: "",
  LITELLM_API_KEY: "",
};

describe("getLlmCredentials", () => {
  beforeEach(() => {
    mockGetCredentials.mockResolvedValue(
      new Ok({ credential: { content: { api_key: "sk-test" } } })
    );
  });

  it("returns Uday-managed LLM credentials for non-BYOK workspaces", async () => {
    const { authenticator } = await createResourceTest({ role: "admin" });

    const result = await getLlmCredentials(authenticator, {
      skipEmbeddingApiKeyRequirement: true,
    });

    expect(result).toEqual({
      // AGENT_PLATFORM_PROJECT_ID (Vertex) is present in the map but unset in
      // the test env — kept explicit so additions to the Uday-managed key set
      // surface here instead of silently passing.
      AGENT_PLATFORM_PROJECT_ID: undefined,
      ANTHROPIC_API_KEY: "",
      AZURE_OPENAI_API_KEY: "",
      AZURE_OPENAI_ENDPOINT: "",
      MISTRAL_API_KEY: "",
      OPENAI_API_KEY: "",
      OPENAI_BASE_URL: "",
      OPENAI_USE_EU_ENDPOINT: "false",
      TEXTSYNTH_API_KEY: "",
      GOOGLE_AI_STUDIO_API_KEY: "",
      DEEPSEEK_API_KEY: "",
      ZAI_API_KEY: "",
      FIREWORKS_API_KEY: "",
      XAI_API_KEY: "",
      LITELLM_API_KEY: "",
    });
  });

  it("returns mapped credentials for BYOK workspace with multiple providers", async () => {
    const { authenticator } = await createResourceTest({
      role: "admin",
      isByok: true,
    });
    const workspace = authenticator.getNonNullableWorkspace();

    await ProviderCredentialFactory.basic(workspace, "openai");
    await ProviderCredentialFactory.basic(workspace, "anthropic");
    await ProviderCredentialFactory.basic(workspace, "z_ai");

    mockGetCredentials.mockImplementation(
      ({ credentialsId }: { credentialsId: string }) => {
        if (credentialsId === "cred-openai") {
          return new Ok({
            credential: { content: { api_key: "sk-openai-test" } },
          });
        }
        if (credentialsId === "cred-anthropic") {
          return new Ok({
            credential: { content: { api_key: "sk-anthropic-test" } },
          });
        }
        if (credentialsId === "cred-z_ai") {
          return new Ok({
            credential: { content: { api_key: "sk-zai-test" } },
          });
        }
        throw new Error(`Unexpected credentialsId: ${credentialsId}`);
      }
    );

    const result = await getLlmCredentials(authenticator, {
      skipEmbeddingApiKeyRequirement: true,
    });

    expect(result).toEqual({
      ...UDAY_MANAGED_FLOOR,
      OPENAI_API_KEY: "sk-openai-test",
      OPENAI_EMBEDDING_API_KEY: "sk-openai-test",
      ANTHROPIC_API_KEY: "sk-anthropic-test",
      ZAI_API_KEY: "sk-zai-test",
      ...BASE_VARIABLES,
    });
  });

  it("returns empty credentials for BYOK workspace with no providers", async () => {
    const { authenticator } = await createResourceTest({
      role: "admin",
      isByok: true,
    });

    const result = await getLlmCredentials(authenticator, {
      skipEmbeddingApiKeyRequirement: true,
    });

    expect(result).toEqual({
      ...UDAY_MANAGED_FLOOR,
      ...BASE_VARIABLES,
    });
  });

  it("keeps the platform-managed key floor for BYOK workspaces with no stored keys (overlay)", async () => {
    const { authenticator } = await createResourceTest({
      role: "admin",
      isByok: true,
    });

    const result = await getLlmCredentials(authenticator, {
      skipEmbeddingApiKeyRequirement: true,
    });

    expect(result).toEqual({
      ...UDAY_MANAGED_FLOOR,
      ...BASE_VARIABLES,
    });
  });

  describe("skipEmbeddingApiKeyRequirement", () => {
    it("does not throw for non-BYOK workspaces even without embedding key", async () => {
      const { authenticator } = await createResourceTest({ role: "admin" });

      const result = await getLlmCredentials(authenticator);

      expect(result.OPENAI_EMBEDDING_API_KEY).toBeUndefined();
    });

    it("does not throw for BYOK workspace when OpenAI credentials are configured", async () => {
      const { authenticator } = await createResourceTest({
        role: "admin",
        isByok: true,
      });
      const workspace = authenticator.getNonNullableWorkspace();

      await ProviderCredentialFactory.basic(workspace, "openai");

      const result = await getLlmCredentials(authenticator);

      expect(result.OPENAI_EMBEDDING_API_KEY).toBe("sk-test");
    });

    it("throws for BYOK workspace when OpenAI credentials are not configured", async () => {
      const { authenticator } = await createResourceTest({
        role: "admin",
        isByok: true,
      });

      await expect(getLlmCredentials(authenticator)).rejects.toThrow(
        "[BYOK] This action requires OPENAI_EMBEDDING_API_KEY to be configured."
      );
    });

    it("throws for BYOK workspace when only non-OpenAI credentials are configured", async () => {
      const { authenticator } = await createResourceTest({
        role: "admin",
        isByok: true,
      });
      const workspace = authenticator.getNonNullableWorkspace();

      await ProviderCredentialFactory.basic(workspace, "anthropic");

      await expect(getLlmCredentials(authenticator)).rejects.toThrow(
        "[BYOK] This action requires OPENAI_EMBEDDING_API_KEY to be configured."
      );
    });

    it("does not throw for BYOK workspace when skipping embedding key requirement", async () => {
      const { authenticator } = await createResourceTest({
        role: "admin",
        isByok: true,
      });

      const result = await getLlmCredentials(authenticator, {
        skipEmbeddingApiKeyRequirement: true,
      });

      expect(result).toEqual({
        ...UDAY_MANAGED_FLOOR,
        ...BASE_VARIABLES,
      });
    });
  });

  it("throws when OAuth fetch fails for a provider", async () => {
    const { authenticator } = await createResourceTest({
      role: "admin",
      isByok: true,
    });
    const workspace = authenticator.getNonNullableWorkspace();

    await ProviderCredentialFactory.basic(workspace, "openai");

    mockGetCredentials.mockResolvedValue({
      isErr: () => true,
      error: { message: "OAuth service unavailable" },
    });

    await expect(
      getLlmCredentials(authenticator, {
        skipEmbeddingApiKeyRequirement: true,
      })
    ).rejects.toThrow("Failed to fetch OAuth credentials for provider openai");
  });

  // Staged-env tests come last:
  // EnvironmentConfig.getOptionalEnvVariable caches truthy values for the
  // worker's lifetime, so every earlier exact-set expectation above must run
  // before any UDAY_MANAGED_* key is staged here.

  it("embedding requirement is satisfied by a staged platform OpenAI key (overlay)", async () => {
    vi.stubEnv("UDAY_MANAGED_OPENAI_API_KEY", "platform-openai-key");
    const { authenticator } = await createResourceTest({
      role: "admin",
      isByok: true,
    });

    // No skipEmbeddingApiKeyRequirement: the embedding-key requirement is
    // active. The platform OpenAI key is the guaranteed fallback (spec #394
    // decision (a): the assertion fires only when BOTH platform and stored
    // OpenAI keys are absent).
    const result = await getLlmCredentials(authenticator);

    expect(result.OPENAI_API_KEY).toBe("platform-openai-key");
  });

  it("stored keys override a staged platform key per provider (overlay floor under customer keys)", async () => {
    vi.stubEnv("UDAY_MANAGED_ANTHROPIC_API_KEY", "platform-anthropic-key");
    const { authenticator } = await createResourceTest({
      role: "admin",
      isByok: true,
    });
    const workspace = authenticator.getNonNullableWorkspace();

    await ProviderCredentialFactory.basic(workspace, "openai");

    mockGetCredentials.mockImplementation(
      ({ credentialsId }: { credentialsId: string }) => {
        if (credentialsId === "cred-openai") {
          return new Ok({
            credential: { content: { api_key: "sk-openai-test" } },
          });
        }
        throw new Error(`Unexpected credentialsId: ${credentialsId}`);
      }
    );

    const result = await getLlmCredentials(authenticator, {
      skipEmbeddingApiKeyRequirement: true,
    });

    // Stored key wins for openai; the staged platform key stays under it for
    // anthropic.
    expect(result.OPENAI_API_KEY).toBe("sk-openai-test");
    expect(result.OPENAI_EMBEDDING_API_KEY).toBe("sk-openai-test");
    expect(result.ANTHROPIC_API_KEY).toBe("platform-anthropic-key");
  });
});
