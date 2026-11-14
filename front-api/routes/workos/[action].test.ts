import { resolveLoginProviderParams } from "@front-api/routes/workos/[action]";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("resolveLoginProviderParams", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("defaults to authkit when the provider is absent", () => {
    expect(resolveLoginProviderParams(undefined)).toEqual({
      ok: true,
      provider: "authkit",
    });
    expect(resolveLoginProviderParams(null)).toEqual({
      ok: true,
      provider: "authkit",
    });
  });

  it("passes native social providers through (canonical WorkOS values)", () => {
    expect(resolveLoginProviderParams("GoogleOAuth")).toEqual({
      ok: true,
      provider: "GoogleOAuth",
    });
    expect(resolveLoginProviderParams("GitHubOAuth")).toEqual({
      ok: true,
      provider: "GitHubOAuth",
    });
  });

  it("short spellings are aliases of the canonical values", () => {
    expect(resolveLoginProviderParams("Google")).toEqual({
      ok: true,
      provider: "GoogleOAuth",
    });
    expect(resolveLoginProviderParams("GitHub")).toEqual({
      ok: true,
      provider: "GitHubOAuth",
    });
  });

  it("explicit authkit is the default behavior", () => {
    expect(resolveLoginProviderParams("authkit")).toEqual({
      ok: true,
      provider: "authkit",
    });
  });

  it("unknown providers fall back to authkit (screenHint posture)", () => {
    expect(resolveLoginProviderParams("zoho")).toEqual({
      ok: true,
      provider: "authkit",
    });
    expect(resolveLoginProviderParams("google")).toEqual({
      ok: true,
      provider: "authkit",
    });
    expect(resolveLoginProviderParams("AppleOAuth")).toEqual({
      ok: true,
      provider: "authkit",
    });
  });

  it("Zoho without a configured connection refuses honestly", () => {
    vi.stubEnv("WORKOS_ZOHO_CONNECTION_ID", "");
    expect(resolveLoginProviderParams("Zoho")).toEqual({
      ok: false,
      reason: "zoho_not_configured",
    });
  });

  it("Zoho maps to the custom OIDC connection id", () => {
    vi.stubEnv("WORKOS_ZOHO_CONNECTION_ID", "conn_123");
    expect(resolveLoginProviderParams("Zoho")).toEqual({
      ok: true,
      provider: "authkit",
      connectionId: "conn_123",
    });
  });
});
