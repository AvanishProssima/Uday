import type { ToolHandlerExtra } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { irepsClient } from "@app/lib/api/actions/servers/ireps/client";
import { TOOLS } from "@app/lib/api/actions/servers/ireps/tools";
import type { Authenticator } from "@app/lib/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The sidecar client is the seam: every handler branch runs against these
// mocks — no sidecar, no browser, no DB (#206 builds against the stub by
// design; #207/#208 implement the other side of this contract).
vi.mock("@app/lib/api/actions/servers/ireps/client", () => ({
  irepsClient: {
    loginStatus: vi.fn(),
    loginStart: vi.fn(),
    loginSubmitCaptcha: vi.fn(),
    loginSubmitOtp: vi.fn(),
    search: vi.fn(),
    getTender: vi.fn(),
  },
}));

const mockedClient = vi.mocked(irepsClient);

beforeEach(() => {
  vi.resetAllMocks();
});

function extra(): Omit<ToolHandlerExtra, "runContext"> {
  return {
    // The ireps handlers never read auth (the sidecar session is global),
    // so the authenticator is a shape placeholder.
    auth: { kind: "placeholder" } as unknown as Authenticator,
    authInfo: {
      token: "ireps-test-token",
      clientId: "ireps-test-client",
      scopes: [],
    },
    requestId: "ireps-tools-test",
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

describe("ireps_search", () => {
  it("returns structured results on ok", async () => {
    mockedClient.search.mockResolvedValue({
      outcome: "ok",
      total: 2,
      results: [
        {
          tenderNo: "ECR1",
          title: "Signalling works",
          organisation: "East Central Railway",
          status: "Published",
          workArea: "Works",
          dueDate: "2026-10-01",
          detailUrl: "https://www.ireps.gov.in/t/ECR1",
        },
        { tenderNo: "ECR2", title: "Track work" },
      ],
    });
    const result = await callTool("ireps_search", { query: "signalling" });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        total: number;
        results: unknown[];
      };
      expect(parsed.total).toBe(2);
      expect(parsed.results).toHaveLength(2);
    }
    expect(mockedClient.search).toHaveBeenCalledWith("signalling", undefined);
  });

  it("maps login_required to an actionable guidance payload", async () => {
    mockedClient.search.mockResolvedValue({ outcome: "login_required" });
    const result = await callTool("ireps_search", { query: "anything" });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        outcome: string;
        guidance: string;
      };
      expect(parsed.outcome).toBe("login_required");
      expect(parsed.guidance).toContain("ireps_login_start");
    }
  });

  it("maps site_changed and rate_limited without retry loops", async () => {
    mockedClient.search.mockResolvedValueOnce({ outcome: "site_changed" });
    mockedClient.search.mockResolvedValueOnce({ outcome: "rate_limited" });
    for (const outcome of ["site_changed", "rate_limited"]) {
      const result = await callTool("ireps_search", { query: "anything" });
      expect(result.isOk()).toBe(true);
      if (result.isOk()) {
        expect(
          (JSON.parse(textOf(result.value)) as { outcome: string }).outcome
        ).toBe(outcome);
      }
    }
  });

  it("returns a tracked:false MCPError when the sidecar is unreachable", async () => {
    mockedClient.search.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const result = await callTool("ireps_search", { query: "anything" });
    expect(result.isErr()).toBe(true);
  });
});

describe("ireps_get_tender", () => {
  it("returns the tender record on ok and echoes login_required/not_found", async () => {
    mockedClient.getTender.mockResolvedValueOnce({
      outcome: "ok",
      tender: { tenderNo: "ECR1", title: "Signalling works" },
    });
    mockedClient.getTender.mockResolvedValueOnce({ outcome: "login_required" });
    mockedClient.getTender.mockResolvedValueOnce({ outcome: "not_found" });

    const ok = await callTool("ireps_get_tender", { tenderId: "ECR1" });
    expect(ok.isOk()).toBe(true);
    if (ok.isOk()) {
      expect(
        (JSON.parse(textOf(ok.value)) as { tender: { tenderNo: string } })
          .tender.tenderNo
      ).toBe("ECR1");
    }
    const login = await callTool("ireps_get_tender", { tenderId: "ECR1" });
    if (login.isOk()) {
      expect(
        (JSON.parse(textOf(login.value)) as { outcome: string }).outcome
      ).toBe("login_required");
    } else {
      throw new Error("expected Ok");
    }
    const notFound = await callTool("ireps_get_tender", { tenderId: "ECR1" });
    if (notFound.isOk()) {
      expect(
        (JSON.parse(textOf(notFound.value)) as { outcome: string }).outcome
      ).toBe("not_found");
    } else {
      throw new Error("expected Ok");
    }
  });
});

describe("login relay tools", () => {
  it("login_status passes the state through", async () => {
    mockedClient.loginStatus.mockResolvedValue({ state: "logged_in" });
    const result = await callTool("ireps_login_status", {});
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(
        (JSON.parse(textOf(result.value)) as { state: string }).state
      ).toBe("logged_in");
    }
  });

  it("login_start returns the captcha as an image content block", async () => {
    mockedClient.loginStart.mockResolvedValue({
      state: "awaiting_captcha",
      captcha: { mimeType: "image/png", data: "aWNlcHM=" },
    });
    const result = await callTool("ireps_login_start", {});
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const blocks = result.value as Array<{
        type: string;
        mimeType?: string;
        data?: string;
      }>;
      const image = blocks.find((b) => b.type === "image");
      expect(image?.mimeType).toBe("image/png");
      expect(image?.data).toBe("aWNlcHM=");
    }
  });

  it("login_start degrades to text when no captcha is present", async () => {
    mockedClient.loginStart.mockResolvedValue({ state: "expired" });
    const result = await callTool("ireps_login_start", {});
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const blocks = result.value as Array<{ type: string }>;
      expect(blocks.some((b) => b.type === "image")).toBe(false);
    }
  });

  it("submit_captcha carries guidance into the awaiting_otp step", async () => {
    mockedClient.loginSubmitCaptcha.mockResolvedValue({
      state: "awaiting_otp",
    });
    const result = await callTool("ireps_login_submit_captcha", {
      captchaText: "4erd7",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        guidance?: string;
      };
      expect(parsed.state).toBe("awaiting_otp");
      expect(parsed.guidance).toContain("ireps_login_submit_otp");
    }
    expect(mockedClient.loginSubmitCaptcha).toHaveBeenCalledWith("4erd7");
  });

  it("submit_otp announces success and instructs a search retry", async () => {
    mockedClient.loginSubmitOtp.mockResolvedValue({ state: "logged_in" });
    const result = await callTool("ireps_login_submit_otp", { otp: "465558" });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parsed = JSON.parse(textOf(result.value)) as {
        state: string;
        guidance?: string;
      };
      expect(parsed.state).toBe("logged_in");
      expect(parsed.guidance).toContain("search");
    }
  });

  it("submit failures (wrong captcha) surface the sidecar reason without an error", async () => {
    mockedClient.loginSubmitCaptcha.mockResolvedValue({
      state: "awaiting_captcha",
      reason: "captcha mismatch",
    });
    const result = await callTool("ireps_login_submit_captcha", {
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

  it("a wrong OTP lands in the login_failed state with its reason", async () => {
    mockedClient.loginSubmitOtp.mockResolvedValue({
      state: "login_failed",
      reason: "invalid otp",
    });
    const result = await callTool("ireps_login_submit_otp", { otp: "000000" });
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

  it("login tools return the same MCPError when the sidecar is unreachable", async () => {
    mockedClient.loginStatus.mockRejectedValue(new Error("connect ETIMEDOUT"));
    const result = await callTool("ireps_login_status", {});
    expect(result.isErr()).toBe(true);
  });
});
