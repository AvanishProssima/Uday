import { webSessionClient } from "@app/lib/api/actions/servers/web_session/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The HTTP seam: global fetch is stubbed (the SPA base-url/default-init
// resolvers are unset in the node env, so clientFetch is a plain fetch
// passthrough). These tests pin the sidecar wire contract #207/#208 implement
// — methods, paths, bodies, the abort signal, and the zod-validated response
// union.
const fetchMock = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  process.env.WEB_SESSION_BASE_URL = "http://sidecar-test:9999";
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.WEB_SESSION_BASE_URL;
});

function respond(payload: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });
}

function lastCall(): [string, RequestInit] {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) {
    throw new Error("fetch was not called");
  }
  return call as unknown as [string, RequestInit];
}

describe("webSessionClient", () => {
  it("POSTs /fetch with the url and screenshot and parses the ok outcome", async () => {
    respond({
      outcome: "ok",
      url: "https://example.com",
      title: "Example",
      content: "# hello",
      sessionUsed: false,
      screenshot: { mimeType: "image/png", data: "c2NyZWVu" },
    });
    const res = await webSessionClient.fetch("https://example.com", true);
    expect(res).toEqual({
      outcome: "ok",
      url: "https://example.com",
      title: "Example",
      content: "# hello",
      sessionUsed: false,
      screenshot: { mimeType: "image/png", data: "c2NyZWVu" },
    });
    const [url, init] = lastCall();
    expect(url).toBe("http://sidecar-test:9999/fetch");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual({
      url: "https://example.com",
      screenshot: true,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("parses the login_required and error fetch outcomes", async () => {
    respond({ outcome: "login_required", site: "ireps" });
    const loginRequired = await webSessionClient.fetch(
      "https://www.ireps.gov.in/epsn/anonymSearch.do"
    );
    expect(loginRequired).toEqual({
      outcome: "login_required",
      site: "ireps",
    });

    respond({ outcome: "error", error: "navigation timeout" });
    const errored = await webSessionClient.fetch("https://example.com");
    expect(errored).toEqual({ outcome: "error", error: "navigation timeout" });
  });

  it("GETs /login/status with the site as a query param and no body", async () => {
    respond({ state: "logged_in", lastLoggedInAt: null });
    const res = await webSessionClient.loginStatus("ireps");
    expect(res).toEqual({ state: "logged_in", lastLoggedInAt: null });
    const [url, init] = lastCall();
    expect(url).toBe("http://sidecar-test:9999/login/status?site=ireps");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it("POSTs each login-relay step with its site-scoped body", async () => {
    respond({
      state: "awaiting_captcha",
      captcha: { mimeType: "image/png", data: "aXJlcHM=" },
    });
    await webSessionClient.loginStart("ireps", "9999999999");
    expect(lastCall()[0]).toBe("http://sidecar-test:9999/login/start");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      site: "ireps",
      mobile: "9999999999",
    });

    // The solve mode rides the same call when requested (default: omitted).
    respond({
      state: "awaiting_captcha",
      captcha: { mimeType: "image/png", data: "aXJlcHM=" },
    });
    await webSessionClient.loginStart("ireps", "9999999999", "human");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      site: "ireps",
      mobile: "9999999999",
      solve: "human",
    });

    respond({ state: "awaiting_otp" });
    await webSessionClient.loginSubmitCaptcha("ireps", "4erd7");
    expect(lastCall()[0]).toBe("http://sidecar-test:9999/login/captcha");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      site: "ireps",
      captchaText: "4erd7",
    });

    respond({ state: "logged_in" });
    await webSessionClient.loginSubmitOtp("ireps", "465558");
    expect(lastCall()[0]).toBe("http://sidecar-test:9999/login/otp");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      site: "ireps",
      otp: "465558",
    });
  });

  it("throws a descriptive error on non-2xx statuses", async () => {
    respond({ error: "boom" }, 503);
    await expect(webSessionClient.fetch("https://example.com")).rejects.toThrow(
      /HTTP 503 on \/fetch/
    );
  });

  it("fails loud on contract-violating payloads instead of casting them through", async () => {
    // ok outcome missing every required field.
    respond({ outcome: "ok" });
    await expect(webSessionClient.fetch("https://example.com")).rejects.toThrow(
      /contract violation on \/fetch/
    );

    // Unknown login state.
    respond({ state: "happening" });
    await expect(webSessionClient.loginStatus("ireps")).rejects.toThrow(
      /contract violation on \/login\/status/
    );
  });
});
