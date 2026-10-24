import {
  getMcpAuthorizationServerUrl,
  getMcpProtectedResourcePath,
  getMcpResourceServerUrl,
  getMcpResourceServerUrlForClient,
  normalizeOAuthUrl,
} from "@app/lib/api/mcp_server/urls";
import { afterEach, describe, expect, it } from "vitest";

// The URL builders read env lazily (config getters at call time), so tests
// set the env vars each case needs and restore them after.
const API_BASE_URL = "https://api.prossimatech.com";

function setApiBaseUrl(url: string | undefined) {
  if (url === undefined) {
    delete process.env.NEXT_PUBLIC_UDAY_API_URL;
  } else {
    process.env.NEXT_PUBLIC_UDAY_API_URL = url;
  }
}

describe("MCP OAuth URL builders", () => {
  afterEach(() => {
    setApiBaseUrl(undefined);
  });

  describe("getMcpResourceServerUrl (audit F6: discovery must serve JSON, not SPA HTML)", () => {
    it("advertises the API origin — where /.well-known and /mcp are actually served", () => {
      setApiBaseUrl(API_BASE_URL);

      expect(getMcpResourceServerUrl()).toBe(`${API_BASE_URL}/mcp`);
    });

    it("matches the URL shown to clients in the UI (one origin, both audiences)", () => {
      setApiBaseUrl(API_BASE_URL);

      expect(getMcpResourceServerUrl()).toBe(
        getMcpResourceServerUrlForClient()
      );
    });

    it("never derives from the client-facing (SPA) origin", () => {
      setApiBaseUrl(API_BASE_URL);
      // The SPA origin serves index.html for these paths; if the resource
      // server URL ever points there again, MCP clients get HTML (F6).
      process.env.UDAY_CLIENT_FACING_URL = "https://uday.prossimatech.com";
      try {
        expect(getMcpResourceServerUrl()).not.toContain(
          "uday.prossimatech.com"
        );
      } finally {
        delete process.env.UDAY_CLIENT_FACING_URL;
      }
    });

    it("normalizes trailing slashes and stray paths", () => {
      setApiBaseUrl(`${API_BASE_URL}/`);

      expect(getMcpResourceServerUrl()).toBe(`${API_BASE_URL}/mcp`);
    });
  });

  describe("getMcpAuthorizationServerUrl", () => {
    it("is the resource server's origin (the API host)", () => {
      setApiBaseUrl(API_BASE_URL);

      expect(getMcpAuthorizationServerUrl()).toBe(API_BASE_URL);
    });
  });

  describe("getMcpProtectedResourcePath", () => {
    it("appends the resource pathname to the well-known prefix", () => {
      setApiBaseUrl(API_BASE_URL);

      expect(getMcpProtectedResourcePath(getMcpResourceServerUrl())).toBe(
        "/.well-known/oauth-protected-resource/mcp"
      );
    });
  });

  describe("normalizeOAuthUrl (RFC 8707 canonical form)", () => {
    it("strips query and hash, keeps the path, drops the trailing slash", () => {
      expect(normalizeOAuthUrl("https://api.example.com/mcp/?a=1#frag")).toBe(
        "https://api.example.com/mcp"
      );
    });

    it("adds the https scheme when missing", () => {
      expect(normalizeOAuthUrl("api.example.com/mcp")).toBe(
        "https://api.example.com/mcp"
      );
    });

    it("reduces a bare origin to itself", () => {
      expect(normalizeOAuthUrl("https://api.example.com")).toBe(
        "https://api.example.com"
      );
    });
  });
});
