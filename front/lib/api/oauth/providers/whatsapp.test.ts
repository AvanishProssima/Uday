import { WhatsAppOAuthProvider } from "@app/lib/api/oauth/providers/whatsapp";
import type { OAuthConnectionType } from "@app/types/oauth/lib";
import { describe, expect, it, vi } from "vitest";

vi.mock("@app/lib/api/config", () => ({
  default: {
    getAppUrl: () => "https://uday.prossimatech.com",
    getWhatsAppMetaAppId: () => null,
    getWhatsAppMetaAppSecret: () => null,
    getWhatsAppMetaConfigId: () => null,
  },
}));

function pendingConnection(
  metadata: Record<string, string> = {}
): OAuthConnectionType {
  return {
    connection_id: "con_whatsapp_flow_state_nonce",
    created: Date.now(),
    metadata,
    provider: "whatsapp",
    status: "pending",
  };
}

// The OAuth-provider seam for the WhatsApp Connection (ticket #459): the
// setup URL is the in-product Embedded Signup launcher page (ES v4 is a
// FB.login flow on OUR page — not an external authorize redirect), and the
// workspace-scoped connection is platform_actions-only.

describe("WhatsAppOAuthProvider.setupUri", () => {
  it("points at the in-product Embedded Signup launcher for the connection's workspace", () => {
    const provider = new WhatsAppOAuthProvider();

    const uri = provider.setupUri({
      connection: pendingConnection({ workspace_id: "wrk123" }),
      useCase: "platform_actions",
    });

    const url = new URL(uri);
    expect(url.origin).toBe("https://uday.prossimatech.com");
    expect(url.pathname).toBe("/w/wrk123/oauth/whatsapp/embedded-signup");
    expect(url.searchParams.get("connection_id")).toBe(
      "con_whatsapp_flow_state_nonce"
    );
  });

  it("carries the opener origin through so the launcher can postMessage the connect dialog", () => {
    const provider = new WhatsAppOAuthProvider();

    const uri = provider.setupUri({
      connection: pendingConnection({
        workspace_id: "wrk123",
        opener_origin: "https://app.example.com",
      }),
      useCase: "platform_actions",
    });

    const url = new URL(uri);
    expect(url.searchParams.get("opener_origin")).toBe(
      "https://app.example.com"
    );
  });
});

describe("WhatsAppOAuthProvider — query extraction", () => {
  it("reads the ES callback code and the connection id from the launcher query", () => {
    const provider = new WhatsAppOAuthProvider();

    expect(
      provider.codeFromQuery({
        code: "AQA-signup-code",
        connection_id: "con_x",
      })
    ).toBe("AQA-signup-code");
    expect(
      provider.connectionIdFromQuery({
        code: "AQA-signup-code",
        connection_id: "con_x",
      })
    ).toBe("con_x");
    expect(provider.codeFromQuery({})).toBeNull();
    expect(provider.connectionIdFromQuery({})).toBeNull();
  });
});

describe("WhatsAppOAuthProvider.isExtraConfigValid", () => {
  it("accepts platform_actions with no extra config — the WhatsApp Connection is workspace-scoped", () => {
    const provider = new WhatsAppOAuthProvider();

    expect(provider.isExtraConfigValid({}, "platform_actions")).toBe(true);
  });

  it("rejects extra config on platform_actions and every other use case", () => {
    const provider = new WhatsAppOAuthProvider();

    expect(
      provider.isExtraConfigValid({ client_id: "x" }, "platform_actions")
    ).toBe(false);
    expect(provider.isExtraConfigValid({}, "personal_actions")).toBe(false);
    expect(provider.isExtraConfigValid({}, "connection")).toBe(false);
    expect(provider.isExtraConfigValid({}, "bot")).toBe(false);
  });
});
