import type { ToolHandlerExtra } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { webSessionClient } from "@app/lib/api/actions/servers/web_session/client";
import { TOOLS } from "@app/lib/api/actions/servers/web_session/tools";
import type { Authenticator } from "@app/lib/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The sidecar client is the seam: every handler branch runs against these
// mocks — no sidecar, no browser, no DB (#206 builds against the stub by
// design; #207/#208 implement the other side of this contract).
vi.mock("@app/lib/api/actions/servers/web_session/client", () => ({
  webSessionClient: {
    fetch: vi.fn(),
    loginStatus: vi.fn(),
    loginStart: vi.fn(),
    loginSubmitCaptcha: vi.fn(),
    loginSubmitOtp: vi.fn(),
  },
}));

const mockedClient = vi.mocked(webSessionClient);

beforeEach(() => {
  vi.resetAllMocks();
});

function extra(): Omit<ToolHandlerExtra, "runContext"> {
  return {
    // The web_session handlers never read auth (the sidecar session is
    // global), so the authenticator is a shape placeholder.
    auth: { kind: "placeholder" } as unknown as Authenticator,
    authInfo: {
      token: "web-session-test-token",
      clientId: "web-session-test-client",
      scopes: [],
    },
    requestId: "web-session-tools-test",
    sendNotification: async () => {},
    sendRequest: async () => {
      throw new Error("Unexpected MCP request");
    },
    signal: new AbortController().signal,
  };
}

async function callTool(
  name: string,
  params: Record<string, unknown> = {}
): Promise<Awaited<ReturnType<(typeof TOOLS)[number]["handler"]>>> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) {
    throw new Error(`tool not found: ${name}`);
  }
  const e = extra();
  // @ts-expect-error These handlers do not read runContext.
  return tool.handler(params, e);
}

function textOf(content: unknown): string {
  const blocks = content as Array<{ type: string; text?: string }>;
  const text = blocks.find((b) => b.type === "text")?.text;
  if (!text) {
    throw new Error("no text block in result");
  }
  return text;
}

describe("web_session_fetch", () => {
  it("returns page content and flags a replayed session on ok", async () => {
    mockedClient.fetch.mockResolvedValue({
      outcome: "ok",
      url: "https://www.ireps.gov.in/epsn/anonymSearch.do",
      title: "Search",
      content: "# tender results",
      sessionUsed: true,
    });
    const result = await callTool("web_session_fetch", {
      url: "https://www.ireps.gov.in/epsn/anonymSearch.do",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        outcome: string;
        sessionUsed: boolean;
        content: string;
      };
      expect(parsed.outcome).toBe("ok");
      expect(parsed.sessionUsed).toBe(true);
      expect(parsed.content).toContain("tender results");
    }
    expect(mockedClient.fetch).toHaveBeenCalledWith(
      "https://www.ireps.gov.in/epsn/anonymSearch.do",
      undefined,
      undefined
    );
  });

  it("passes actions through to the sidecar", async () => {
    mockedClient.fetch.mockResolvedValue({
      outcome: "ok",
      url: "https://www.ireps.gov.in/epsn/anonymSearch.do",
      title: "Search",
      content: "# tender rows after click",
      sessionUsed: true,
      actionsApplied: ["click"],
    });
    const actions = [
      { type: "click" as const, selector: "input[value='Show Results']" },
    ];
    const result = await callTool("web_session_fetch", {
      url: "https://www.ireps.gov.in/epsn/anonymSearch.do",
      actions,
    });
    expect(result.isOk()).toBe(true);
    expect(mockedClient.fetch).toHaveBeenCalledWith(
      "https://www.ireps.gov.in/epsn/anonymSearch.do",
      undefined,
      actions
    );
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        actionsApplied?: string[];
      };
      expect(parsed.actionsApplied).toEqual(["click"]);
    }
  });

  it("includes the screenshot as an image content block when requested", async () => {
    mockedClient.fetch.mockResolvedValue({
      outcome: "ok",
      url: "https://example.com",
      title: "Example",
      content: "example",
      sessionUsed: false,
      screenshot: { mimeType: "image/png", data: "c2NyZWVu" },
    });
    const result = await callTool("web_session_fetch", {
      url: "https://example.com",
      screenshot: true,
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const blocks = result.value as Array<{
        type: string;
        mimeType?: string;
        data?: string;
      }>;
      const image = blocks.find((b) => b.type === "image");
      expect(image?.mimeType).toBe("image/png");
      expect(image?.data).toBe("c2NyZWVu");
    }
  });

  it("truncates oversized page content with an explicit marker", async () => {
    mockedClient.fetch.mockResolvedValue({
      outcome: "ok",
      url: "https://example.com",
      title: "Big",
      content: "x".repeat(60_000),
      sessionUsed: false,
    });
    const result = await callTool("web_session_fetch", {
      url: "https://example.com",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as { content: string };
      expect(parsed.content.length).toBeLessThan(55_000);
      expect(parsed.content).toContain("truncated");
    }
  });

  it("passes the sidecar's error outcome through as Ok text", async () => {
    mockedClient.fetch.mockResolvedValue({
      outcome: "error",
      error: "navigation timeout",
    });
    const result = await callTool("web_session_fetch", {
      url: "https://example.com",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(
        (JSON.parse(textOf(result.value)) as { error: string }).error
      ).toBe("navigation timeout");
    }
  });

  it("returns a tracked:false MCPError when the sidecar is unreachable", async () => {
    mockedClient.fetch.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const result = await callTool("web_session_fetch", {
      url: "https://example.com",
    });
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.tracked).toBe(false);
      expect(result.error.message).toContain("Web-session sidecar call failed");
    }
  });

  it("maps a login_required outcome to guidance naming the site's relay", async () => {
    mockedClient.fetch.mockResolvedValue({
      outcome: "login_required",
      site: "ireps",
    });
    const result = await callTool("web_session_fetch", {
      url: "https://www.ireps.gov.in/epsn/anonymSearch.do",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        outcome: string;
        site: string;
        guidance: string;
      };
      expect(parsed.outcome).toBe("login_required");
      expect(parsed.site).toBe("ireps");
      expect(parsed.guidance).toContain("web_session_login_start");
      expect(parsed.guidance).toContain("ireps");
    }
  });
});

describe("web_session_status", () => {
  it("passes the per-site state through", async () => {
    mockedClient.loginStatus.mockResolvedValue({ state: "logged_in" });
    const result = await callTool("web_session_status", { site: "ireps" });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(
        (JSON.parse(textOf(result.value)) as { state: string }).state
      ).toBe("logged_in");
    }
    expect(mockedClient.loginStatus).toHaveBeenCalledWith("ireps");
  });

  it("returns the same MCPError when the sidecar is unreachable", async () => {
    mockedClient.loginStatus.mockRejectedValue(new Error("connect ETIMEDOUT"));
    const result = await callTool("web_session_status", { site: "ireps" });
    expect(result.isErr()).toBe(true);
  });

  it("adds next-step guidance to the state", async () => {
    mockedClient.loginStatus.mockResolvedValue({ state: "expired" });
    const result = await callTool("web_session_status", { site: "ireps" });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        guidance?: string;
      };
      expect(parsed.state).toBe("expired");
      expect(parsed.guidance).toContain("web_session_login_start");
    }
  });
});

describe("login relay tools", () => {
  it("login_start returns the captcha as an image content block", async () => {
    mockedClient.loginStart.mockResolvedValue({
      state: "awaiting_captcha",
      captcha: { mimeType: "image/png", data: "aXJlcHM=" },
    });
    const result = await callTool("web_session_login_start", {
      site: "ireps",
      mobile: "9999999999",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const blocks = result.value as Array<{
        type: string;
        mimeType?: string;
        data?: string;
      }>;
      const image = blocks.find((b) => b.type === "image");
      expect(image?.mimeType).toBe("image/png");
      expect(image?.data).toBe("aXJlcHM=");
    }
    expect(mockedClient.loginStart).toHaveBeenCalledWith(
      "ireps",
      "9999999999",
      undefined
    );
  });

  it("login_start forwards the solve mode when the user wants to type the captcha", async () => {
    mockedClient.loginStart.mockResolvedValue({
      state: "awaiting_captcha",
      captcha: { mimeType: "image/png", data: "aXJlcHM=" },
    });
    const result = await callTool("web_session_login_start", {
      site: "ireps",
      mobile: "9999999999",
      solve: "human",
    });
    expect(result.isOk()).toBe(true);
    expect(mockedClient.loginStart).toHaveBeenCalledWith(
      "ireps",
      "9999999999",
      "human"
    );
  });

  it("login_start degrades to guided text when no captcha is present", async () => {
    mockedClient.loginStart.mockResolvedValue({ state: "expired" });
    const result = await callTool("web_session_login_start", {
      site: "ireps",
      mobile: "9999999999",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const blocks = result.value as Array<{ type: string }>;
      expect(blocks.some((b) => b.type === "image")).toBe(false);
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        guidance?: string;
      };
      expect(parsed.state).toBe("expired");
      expect(parsed.guidance).toContain("web_session_login_start");
    }
  });

  it("login_start on an already-live session says so and points at the fetch", async () => {
    mockedClient.loginStart.mockResolvedValue({ state: "logged_in" });
    const result = await callTool("web_session_login_start", {
      site: "ireps",
      mobile: "9999999999",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        guidance?: string;
      };
      expect(parsed.state).toBe("logged_in");
      expect(parsed.guidance).toContain("fetch");
    }
  });

  it("submit_captcha carries guidance into the awaiting_otp step", async () => {
    mockedClient.loginSubmitCaptcha.mockResolvedValue({
      state: "awaiting_otp",
    });
    const result = await callTool("web_session_login_submit_captcha", {
      site: "ireps",
      captchaText: "4erd7",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        guidance?: string;
      };
      expect(parsed.state).toBe("awaiting_otp");
      expect(parsed.guidance).toContain("web_session_login_submit_otp");
    }
    expect(mockedClient.loginSubmitCaptcha).toHaveBeenCalledWith(
      "ireps",
      "4erd7"
    );
  });

  it("submit_otp announces success and instructs an authenticated fetch retry", async () => {
    mockedClient.loginSubmitOtp.mockResolvedValue({ state: "logged_in" });
    const result = await callTool("web_session_login_submit_otp", {
      site: "ireps",
      otp: "465558",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        guidance?: string;
      };
      expect(parsed.state).toBe("logged_in");
      expect(parsed.guidance).toContain("fetch");
    }
  });

  it("a wrong OTP lands in the login_failed state with its reason", async () => {
    mockedClient.loginSubmitOtp.mockResolvedValue({
      state: "login_failed",
      reason: "invalid otp",
    });
    const result = await callTool("web_session_login_submit_otp", {
      site: "ireps",
      otp: "000000",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        reason?: string;
      };
      expect(parsed.state).toBe("login_failed");
      expect(parsed.reason).toBe("invalid otp");
    }
  });

  it("submit failures (wrong captcha) surface the sidecar reason without an error", async () => {
    mockedClient.loginSubmitCaptcha.mockResolvedValue({
      state: "awaiting_captcha",
      reason: "captcha mismatch",
    });
    const result = await callTool("web_session_login_submit_captcha", {
      site: "ireps",
      captchaText: "nope",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        reason?: string;
      };
      expect(parsed.reason).toBe("captcha mismatch");
    }
  });

  it("each login tool returns the tracked:false MCPError when the sidecar is unreachable", async () => {
    mockedClient.loginStart.mockRejectedValue(
      new Error("connect ECONNREFUSED")
    );
    mockedClient.loginSubmitCaptcha.mockRejectedValue(
      new Error("connect ECONNREFUSED")
    );
    mockedClient.loginSubmitOtp.mockRejectedValue(
      new Error("connect ECONNREFUSED")
    );

    for (const [name, params] of [
      ["web_session_login_start", { site: "ireps" }],
      ["web_session_login_submit_captcha", { site: "ireps", captchaText: "x" }],
      ["web_session_login_submit_otp", { site: "ireps", otp: "465558" }],
    ] as const) {
      const result = await callTool(name, params);
      expect(result.isErr(), name).toBe(true);
      if (result.isErr()) {
        expect(result.error.tracked, name).toBe(false);
        expect(result.error.message, name).toContain(
          "Web-session sidecar call failed"
        );
      }
    }
  });
});
