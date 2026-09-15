import { beforeEach, describe, expect, it, vi } from "vitest";
import { createIrepsAdapter } from "./adapters.js";
import {
  type BrowserDriver,
  type HandshakeResult,
  type PageHandle,
  type SessionState,
} from "./driver.js";
import { LoginRelay } from "./login.js";
import { createAppServer } from "./server.js";

// ---------------------------------------------------------------------------
// Fakes: a scripted driver (page-shaped, no browser, no network) and a
// scripted site adapter — the #205/#207 test seam.
// ---------------------------------------------------------------------------

type Script =
  | { kind: "text"; text: string }
  | { kind: "captchaAccepted" }
  | { kind: "captchaRejected"; reason: string }
  | { kind: "otpAccepted" }
  | { kind: "otpRejected"; reason: string }
  | { kind: "loggedIn" }
  | { kind: "expired" };

class FakePage implements PageHandle {
  readonly actions: string[] = [];
  currentUrl = "about:blank";
  currentTitle = "blank";
  constructor(private next: () => Script | null) {}

  async url(): Promise<string> {
    return this.currentUrl;
  }
  async title(): Promise<string> {
    return this.currentTitle;
  }
  async goto(url: string): Promise<void> {
    this.currentUrl = url;
    this.actions.push(`goto:${url}`);
  }
  async fill(selector: string, value: string): Promise<void> {
    this.actions.push(`fill:${selector}=${value.replace(/./g, "*")}`);
  }
  async click(selector: string): Promise<void> {
    this.actions.push(`click:${selector}`);
  }
  async getAttribute(): Promise<string | null> {
    const s = this.next();
    return s?.kind === "text" ? null : "data:image/png;base64,YWJj";
  }
  async isVisible(selector: string): Promise<boolean> {
    const s = this.next();
    if (s?.kind === "loggedIn") {
      return false;
    }
    if (s?.kind === "expired") {
      return selector === "#mobileNo";
    }
    return selector !== "#otp";
  }
  async text(): Promise<string> {
    const s = this.next();
    if (!s) {
      return "";
    }
    switch (s.kind) {
      case "captchaAccepted":
      case "otpAccepted":
        return "Please Enter Today's OTP - OTP sent to your mobile";
      case "loggedIn":
        return "Search - Indian Railways tenders";
      case "expired":
        return "Guest Login";
      default:
        return `invalid ${"reason" in s ? s.reason : "wrong captcha"} not match`;
    }
  }
  async evaluate<T>(): Promise<T> {
    return undefined as T;
  }
  async screenshot(): Promise<Buffer> {
    return Buffer.from("fake-png-bytes");
  }
  async waitFor(): Promise<void> {}
}

const SENTINEL_COOKIE = "JSESSIONID=SECRET-SESSION-COOKIE-42";

function fakeDriver(script: () => Script | null): BrowserDriver & {
  pages: FakePage[];
  hydratedWith: Array<SessionState | null>;
} {
  const pages: FakePage[] = [];
  const hydratedWith: Array<SessionState | null> = [];
  return {
    pages,
    hydratedWith,
    async handshake(): Promise<HandshakeResult> {
      return { ok: true, userAgent: "fake" };
    },
    async withSession<T>(
      fn: (
        page: PageHandle,
        capture: () => Promise<SessionState | null>
      ) => Promise<T>,
      opts?: { storageState?: SessionState | null }
    ): Promise<T> {
      hydratedWith.push(opts?.storageState ?? null);
      const page = new FakePage(script);
      pages.push(page);
      const capture = async (): Promise<SessionState | null> => ({
        cookies: [{ name: "JSESSIONID", value: SENTINEL_COOKIE }],
      });
      return fn(page, capture);
    },
  };
}

function fakeAdapter(mobile = "9999999999") {
  let started = false;
  return {
    mobile,
    async startLogin(page: PageHandle) {
      started = true;
      await page.goto("https://site.test/login");
      await page.fill("#mobileNo", this.mobile);
      return { mimeType: "image/png", data: "YWJj" };
    },
    async submitCaptcha(page: PageHandle, captchaText: string) {
      const text = await page.text();
      const accepted = /OTP/i.test(text) && captchaText === "good";
      return accepted
        ? { accepted: true }
        : { accepted: false, reason: "captcha rejected" };
    },
    async submitOtp(page: PageHandle, otp: string) {
      const text = await page.text();
      if (/OTP/i.test(text)) {
        return otp === "123456"
          ? { accepted: true }
          : { accepted: false, reason: "invalid otp" };
      }
      return { accepted: false, reason: "otp rejected" };
    },
    async isLoggedIn(page: PageHandle) {
      const text = await page.text();
      return /tenders/i.test(text);
    },
    get started() {
      return started;
    },
  };
}

// The FakePage's submitOtp outcome detection: after an accepted OTP the
// adapter checks visibility of #otp (gone) — FakePage.isVisible returns
// false for #otp unless the script says expired. Wire the scripts per test.

function newRelay(script: () => Script | null, captchaWindowMs = 95_000) {
  const driver = fakeDriver(script);
  const relay = new LoginRelay({
    driver,
    site: "test",
    adapter: fakeAdapter() as never,
    captchaWindowMs,
  });
  return { driver, relay };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("login relay: happy path", () => {
  it("start → captcha → otp walks the states and stores the session", async () => {
    const { relay } = newRelay(() => ({ kind: "captchaAccepted" }));
    const start = await relay.start();
    expect(start.state).toBe("awaiting_captcha");
    expect(start.captcha).toEqual({ mimeType: "image/png", data: "YWJj" });

    const afterCaptcha = await relay.submitCaptcha("good");
    expect(afterCaptcha.state).toBe("awaiting_otp");

    const afterOtp = await relay.submitOtp("123456");
    expect(afterOtp.state).toBe("logged_in");
    expect(afterOtp.lastLoggedInAt).toBeTruthy();
    expect(relay.sessionState()?.cookies[0]?.name).toBe("JSESSIONID");
  });

  it("verify() keeps a live session logged_in", async () => {
    let script: Script = { kind: "captchaAccepted" };
    const { relay } = newRelay(() => script);
    await relay.start();
    await relay.submitCaptcha("good");
    await relay.submitOtp("123456");
    script = { kind: "loggedIn" };
    const status = await relay.verify();
    expect(status.state).toBe("logged_in");
  });

  it("verify() expires a session the site dropped", async () => {
    let script: Script = { kind: "captchaAccepted" };
    const { relay } = newRelay(() => script);
    await relay.start();
    await relay.submitCaptcha("good");
    await relay.submitOtp("123456");
    script = { kind: "expired" };
    const status = await relay.verify();
    expect(status.state).toBe("expired");
    expect(relay.sessionState()).toBeNull();
  });
});

describe("login relay: failure arms", () => {
  it("a wrong captcha returns to none with a reason (fresh page needed)", async () => {
    const { relay } = newRelay(() => ({
      kind: "captchaRejected",
      reason: "nope",
    }));
    await relay.start();
    const status = await relay.submitCaptcha("bad");
    expect(status.state).toBe("none");
    expect(status.reason).toContain("captcha");
  });

  it("a wrong OTP lands in login_failed with the site's reason", async () => {
    const { relay } = newRelay(() => ({ kind: "captchaAccepted" }));
    await relay.start();
    await relay.submitCaptcha("good");
    const status = await relay.submitOtp("000000");
    expect(status.state).toBe("login_failed");
    expect(status.reason).toBe("invalid otp");
  });

  it("submitCaptcha without a live captcha is a typed miss, not a throw", async () => {
    const { relay } = newRelay(() => null);
    const status = await relay.submitCaptcha("good");
    expect(status.state).toBe("none");
    expect(status.reason).toContain("login start");
  });

  it("submitOtp outside awaiting_otp is a typed miss", async () => {
    const { relay } = newRelay(() => null);
    const status = await relay.submitOtp("123456");
    expect(status.state).toBe("none");
    expect(status.reason).toContain("not awaiting");
  });

  it("an expired captcha window resets to none", async () => {
    const { relay } = newRelay(() => ({ kind: "captchaAccepted" }), 0);
    await relay.start();
    await new Promise((r) => setTimeout(r, 60));
    const status = await relay.submitCaptcha("good");
    expect(["none", "login_failed"]).toContain(status.state);
    expect(status.reason).toBeTruthy();
  });
});

describe("login relay: guards", () => {
  it("blocks the second OTP request within the hour (the site's budget)", async () => {
    const { relay } = newRelay(() => ({
      kind: "captchaRejected",
      reason: "x",
    }));
    await relay.start();
    await relay.submitCaptcha("bad"); // OTP budget consumed on click attempt? No:
    // budget is consumed only when a captcha is ACCEPTED (Get OTP actually
    // fires). Recreate: accept, then reject → second accept blocked.
    const { relay: r2 } = newRelay(() => ({ kind: "captchaAccepted" }));
    await r2.start();
    await r2.submitCaptcha("good"); // 1st OTP request
    await r2.start();
    await r2.submitCaptcha("good"); // 2nd OTP request
    await r2.start();
    const third = await r2.submitCaptcha("good"); // 3rd within the hour
    expect(third.state).toBe("login_failed");
    expect(third.reason).toContain("otp budget");
    expect(r2.otpBudgetExhausted()).toBe(true);
    void relay;
  });

  it("serializes concurrent relay calls (mutex)", async () => {
    const { relay } = newRelay(() => ({ kind: "captchaAccepted" }));
    await relay.start();
    // Fire captcha + otp concurrently; otp must observe the post-captcha
    // state (awaiting_otp), proving the calls did not interleave.
    const [captcha, otp] = await Promise.all([
      relay.submitCaptcha("good"),
      (async () => {
        await new Promise((r) => setTimeout(r, 5));
        return relay.submitOtp("123456");
      })(),
    ]);
    expect(captcha.state).toBe("awaiting_otp");
    expect(otp.state).toBe("logged_in");
  });
});

describe("log audit: session cookies never leave the process", () => {
  it("the sentinel cookie value never appears in stdout/stderr output", async () => {
    const writes: string[] = [];
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: unknown) => {
      writes.push(String(chunk));
      return origOut(chunk as never);
    }) as never);
    vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
      writes.push(String(chunk));
      return origErr(chunk as never);
    }) as never);

    const { relay } = newRelay(() => ({
      kind: "captchaRejected",
      reason: "bad",
    }));
    await relay.start();
    await relay.submitCaptcha("wrong");
    const logged = writes.join("");
    expect(logged).not.toContain("SECRET-SESSION-COOKIE-42");
  });
});

describe("ireps adapter construction", () => {
  it("refuses to build without a configured mobile", () => {
    expect(() => createIrepsAdapter("")).toThrow(/mobile/);
  });
});

describe("HTTP surface (#207 routes)", () => {
  async function withRelayServer(
    script: () => Script | null,
    fn: (base: string) => Promise<void>
  ) {
    const { relay } = newRelay(script);
    const server = createAppServer(
      fakeDriver(() => ({ kind: "text", text: "" })),
      new Map([["test", relay]])
    );
    await new Promise<void>((resolve) => server.listen(0, () => resolve()));
    const addr = server.address();
    if (addr === null || typeof addr === "string") {
      throw new Error("expected tcp address");
    }
    try {
      await fn(`http://127.0.0.1:${addr.port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it("GET /login/status reports the relay state", async () => {
    await withRelayServer(
      () => null,
      async (base) => {
        const res = await fetch(`${base}/login/status?site=test`);
        expect(res.status).toBe(200);
        expect(((await res.json()) as { state: string }).state).toBe("none");
      }
    );
  });

  it("POST login routes resolve the site from the BODY (the pinned client's shape)", async () => {
    await withRelayServer(
      () => ({ kind: "captchaAccepted" }),
      async (base) => {
        // No ?site= in the URL — the client sends {site} in the JSON body.
        const res = await fetch(`${base}/login/otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ site: "test", otp: "123456" }),
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { state: string; reason?: string };
        // No captcha in flight: a typed miss, NOT a 404.
        expect(body.state).toBe("none");
        expect(body.reason).toContain("not awaiting an otp");
      }
    );
  });

  it("POST /fetch returns page content, title, and sessionUsed", async () => {
    const driver = fakeDriver(() => ({ kind: "loggedIn" }));
    const server = createAppServer(driver, new Map());
    await new Promise<void>((resolve) => server.listen(0, () => resolve()));
    const addr = server.address();
    if (addr === null || typeof addr === "string") {
      throw new Error("tcp expected");
    }
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const res = await fetch(`${base}/fetch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/page" }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        outcome: string;
        sessionUsed: boolean;
        content: string;
      };
      expect(body.outcome).toBe("ok");
      expect(body.sessionUsed).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("POST /fetch validates the url shape and protocol", async () => {
    const driver = fakeDriver(() => null);
    const server = createAppServer(driver, new Map());
    await new Promise<void>((resolve) => server.listen(0, () => resolve()));
    const addr = server.address();
    if (addr === null || typeof addr === "string") {
      throw new Error("tcp expected");
    }
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      for (const bad of ["not a url", "ftp://example.com/x"]) {
        const res = await fetch(`${base}/fetch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: bad }),
        });
        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: string }).error).toBeTruthy();
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("unknown site answers 404", async () => {
    await withRelayServer(
      () => null,
      async (base) => {
        const res = await fetch(`${base}/login/status?site=nosite`);
        expect(res.status).toBe(404);
      }
    );
  });

  it("POST /login/otp validates the OTP shape", async () => {
    await withRelayServer(
      () => null,
      async (base) => {
        const res = await fetch(`${base}/login/otp?site=test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ site: "test", otp: "abc" }),
        });
        expect(res.status).toBe(400);
      }
    );
  });

  it("POST /login/captcha requires captchaText", async () => {
    await withRelayServer(
      () => null,
      async (base) => {
        const res = await fetch(`${base}/login/captcha?site=test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ site: "test" }),
        });
        expect(res.status).toBe(400);
      }
    );
  });
});
