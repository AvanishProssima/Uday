import { beforeEach, describe, expect, it, vi } from "vitest";
import { type CaptchaSubmitOutcome, createIrepsAdapter } from "./adapters.js";
import {
  type BrowserDriver,
  type DialogEvent,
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
  /** Test-scripted dialogs, drained by the adapter under test. */
  dialogs: DialogEvent[] = [];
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
    if (this.navigatedAway) {
      return this.afterNavigationText;
    }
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
  /** Simulate a click that NAVIGATES: the first evaluate after the flag is
   * set rejects with playwright's destroyed-context error; text() then
   * returns the post-navigation content. */
  destroyContextOnNextEvaluate = false;
  afterNavigationText = "";
  private navigatedAway = false;
  async evaluate<T>(script?: string): Promise<T> {
    if (script && script.includes("dispatchEvent")) {
      this.actions.push("jsfill");
      return undefined as T;
    }
    if (this.destroyContextOnNextEvaluate) {
      this.destroyContextOnNextEvaluate = false;
      this.navigatedAway = true;
      throw new Error(
        "page.evaluate: Execution context was destroyed, most likely because of a navigation"
      );
    }
    return undefined as T;
  }
  async drainDialogs(): Promise<DialogEvent[]> {
    const out = this.dialogs;
    this.dialogs = [];
    return out;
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

function fakeAdapter(
  mobile = "9999999999",
  auto?: "accepted" | "rejected" | "unknown" | "stale"
) {
  let started = false;
  const startMobiles: string[] = [];
  const otpMobiles: string[] = [];
  return {
    mobile,
    startMobiles,
    otpMobiles,
    async startLogin(page: PageHandle, loginMobile: string) {
      started = true;
      startMobiles.push(loginMobile);
      await page.goto("https://site.test/login");
      await page.fill("#mobileNo", loginMobile);
      return { mimeType: "image/png", data: "YWJj" };
    },
    // The auto-solve fast path, scriptable per test (undefined = the adapter
    // has no fast path, like a site without a leaked captcha answer).
    ...(auto
      ? {
          async autoSolveCaptcha() {
            if (auto === "accepted") {
              return { accepted: true };
            }
            if (auto === "rejected") {
              return {
                accepted: false,
                otpSent: false,
                reason: "auto: captcha rejected",
              };
            }
            if (auto === "stale") {
              return {
                accepted: false,
                otpSent: false,
                captchaStale: true,
                reason: "auto: the site issued a new captcha",
              };
            }
            return { accepted: false, reason: "auto: outcome unknown" };
          },
        }
      : {}),
    async submitCaptcha(page: PageHandle, captchaText: string) {
      const text = await page.text();
      const accepted = /OTP/i.test(text) && captchaText === "good";
      return accepted
        ? { accepted: true }
        : { accepted: false, otpSent: false, reason: "captcha rejected" };
    },
    async submitOtp(page: PageHandle, otp: string, otpMobile: string) {
      otpMobiles.push(otpMobile);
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

function newRelay(
  script: () => Script | null,
  captchaWindowMs = 95_000,
  auto?: "accepted" | "rejected" | "unknown" | "stale"
) {
  const driver = fakeDriver(script);
  const adapter = fakeAdapter("9999999999", auto);
  const relay = new LoginRelay({
    driver,
    site: "test",
    adapter: adapter as never,
    captchaWindowMs,
  });
  return { driver, relay, adapter };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("login relay: happy path", () => {
  it("start → captcha → otp walks the states and stores the session", async () => {
    const { relay } = newRelay(() => ({ kind: "captchaAccepted" }));
    const start = await relay.start({ mobile: "9999999999" });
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
    await relay.start({ mobile: "9999999999" });
    await relay.submitCaptcha("good");
    await relay.submitOtp("123456");
    script = { kind: "loggedIn" };
    const status = await relay.verify();
    expect(status.state).toBe("logged_in");
  });

  it("verify() expires a session the site dropped", async () => {
    let script: Script = { kind: "captchaAccepted" };
    const { relay } = newRelay(() => script);
    await relay.start({ mobile: "9999999999" });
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
    await relay.start({ mobile: "9999999999" });
    const status = await relay.submitCaptcha("bad");
    expect(status.state).toBe("none");
    expect(status.reason).toContain("captcha");
  });

  it("a wrong OTP lands in login_failed with the site's reason", async () => {
    const { relay } = newRelay(() => ({ kind: "captchaAccepted" }));
    await relay.start({ mobile: "9999999999" });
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
    await relay.start({ mobile: "9999999999" });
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
    await relay.start({ mobile: "9999999999" });
    await relay.submitCaptcha("bad"); // OTP budget consumed on click attempt? No:
    // budget is consumed only when a captcha is ACCEPTED (Get OTP actually
    // fires). Recreate: accept, then reject → second accept blocked.
    const { relay: r2 } = newRelay(() => ({ kind: "captchaAccepted" }));
    await r2.start({ mobile: "9999999999" });
    await r2.submitCaptcha("good"); // 1st OTP request
    await r2.start({ mobile: "9999999999" });
    await r2.submitCaptcha("good"); // 2nd OTP request
    await r2.start({ mobile: "9999999999" });
    const third = await r2.submitCaptcha("good"); // 3rd within the hour
    expect(third.state).toBe("login_failed");
    expect(third.reason).toContain("otp budget");
    expect(r2.otpBudgetExhausted()).toBe(true);
    void relay;
  });

  it("a provably-rejected captcha refunds the budget — misreads stay free", async () => {
    const { relay } = newRelay(() => ({
      kind: "captchaRejected",
      reason: "x",
    }));
    for (let i = 0; i < 3; i++) {
      await relay.start({ mobile: "9999999999" });
      await relay.submitCaptcha("bad");
    }
    // Three rejected captchas, zero OTPs sent: the budget must be intact.
    expect(relay.otpBudgetExhausted()).toBe(false);
  });

  it("serializes concurrent relay calls (mutex)", async () => {
    const { relay } = newRelay(() => ({ kind: "captchaAccepted" }));
    await relay.start({ mobile: "9999999999" });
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

describe("login relay: captcha auto-solve fast path (#ver leak)", () => {
  it("auto-accepted start() lands directly in awaiting_otp — no captcha image, no park, and the OTP leg proceeds", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "accepted"
    );
    const start = await relay.start({ mobile: "9999999999" });
    expect(start.state).toBe("awaiting_otp");
    expect(start.captcha).toBeUndefined();
    const afterOtp = await relay.submitOtp("123456");
    expect(afterOtp.state).toBe("logged_in");
  });

  it("auto-rejected start() falls back to the human relay: captcha image still returned, reason kept, submitCaptcha works", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "rejected"
    );
    const start = await relay.start({ mobile: "9999999999" });
    expect(start.state).toBe("awaiting_captcha");
    expect(start.captcha).toEqual({ mimeType: "image/png", data: "YWJj" });
    expect(start.reason).toContain("auto: captcha rejected");
    const afterCaptcha = await relay.submitCaptcha("good");
    expect(afterCaptcha.state).toBe("awaiting_otp");
  });

  it("auto-UNKNOWN start() fails honestly and never re-clicks the same page", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "unknown"
    );
    const start = await relay.start({ mobile: "9999999999" });
    expect(start.state).toBe("login_failed");
    expect(start.reason).toContain("auto: outcome unknown");
    expect(start.captcha).toBeUndefined();
  });

  it("a STALE-captcha auto attempt fails honestly — no parked page, no stale image", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "stale"
    );
    const start = await relay.start({ mobile: "9999999999" });
    expect(start.state).toBe("login_failed");
    expect(start.reason).toContain("new captcha");
    expect(start.captcha).toBeUndefined();
  });

  it("a provably-rejected auto attempt refunds the budget — repeated auto starts stay free", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "rejected"
    );
    for (let i = 0; i < 3; i++) {
      await relay.start({ mobile: "9999999999" });
      await relay.submitCaptcha("bad"); // human also misreads — also refunded
    }
    expect(relay.otpBudgetExhausted()).toBe(false);
  });
});

describe("login relay: solve mode option (human relay on demand)", () => {
  it("solve:'human' skips the auto-solver even when it would accept — the human parks with the captcha", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "accepted"
    );
    const start = await relay.start({ mobile: "9999999999", solve: "human" });
    expect(start.state).toBe("awaiting_captcha");
    expect(start.captcha).toEqual({ mimeType: "image/png", data: "YWJj" });

    // And the full human relay proceeds from there.
    const afterCaptcha = await relay.submitCaptcha("good");
    expect(afterCaptcha.state).toBe("awaiting_otp");
    const afterOtp = await relay.submitOtp("123456");
    expect(afterOtp.state).toBe("logged_in");
  });

  it("solve:'human' spends no OTP budget — the Get OTP click belongs to the human submit", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "accepted"
    );
    await relay.start({ mobile: "9999999999", solve: "human" });
    await relay.submitCaptcha("good"); // the real send happens here
    // start (no send) + submit (one send): budget must show exactly one use,
    // so a second full cycle still fits inside the hourly cap.
    expect(relay.otpBudgetExhausted()).toBe(false);
    const start2 = await relay.start({ mobile: "9999999999", solve: "human" });
    expect(start2.state).toBe("awaiting_captcha");
  });

  it("solve:'auto' behaves exactly like the default — fast path intact", async () => {
    const { relay } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "accepted"
    );
    const start = await relay.start({ mobile: "9999999999", solve: "auto" });
    expect(start.state).toBe("awaiting_otp");
    expect(start.captcha).toBeUndefined();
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
    await relay.start({ mobile: "9999999999" });
    await relay.submitCaptcha("wrong");
    const logged = writes.join("");
    expect(logged).not.toContain("SECRET-SESSION-COOKIE-42");
  });
});

describe("ireps adapter construction", () => {
  it("builds with no per-site configuration — the mobile arrives per login call", () => {
    // The mobile is caller data (the agent asks the user), never deployment
    // config: construction must not depend on it.
    const adapter = createIrepsAdapter();
    expect(adapter.loginDomain).toBe("ireps.gov.in");
  });
});

describe("login relay: per-call mobile threading", () => {
  it("start() passes the caller's mobile to the adapter's startLogin", async () => {
    const { relay, adapter } = newRelay(
      () => ({ kind: "captchaAccepted" }),
      95_000,
      "accepted"
    );
    await relay.start({ mobile: "8887498534" });
    expect(adapter.startMobiles).toEqual(["8887498534"]);
  });

  it("submitOtp replays the SAME mobile the flow started with (the OTP leg refills #mobileNo)", async () => {
    const { relay, adapter } = newRelay(() => ({
      kind: "captchaAccepted",
    }));
    await relay.start({ mobile: "8887498534" });
    await relay.submitCaptcha("good");
    await relay.submitOtp("123456");
    expect(adapter.otpMobiles).toEqual(["8887498534"]);
  });
});

// ---------------------------------------------------------------------------
// Dialog classification — the calibration-proven IREPS outcome channel
// (2026-09-15: alert() with ZERO DOM change; before this, every captcha
// submit was mislabeled "rejected" whatever the real outcome).
// ---------------------------------------------------------------------------

/** A directly-scriptable page for exercising the REAL ireps adapter. */
class StaticPage implements PageHandle {
  readonly actions: string[] = [];
  /** Scripted to appear when the adapter clicks — evaluate() IS the DOM
   * click in this adapter, so dialogs raise there, like the real site. */
  scriptedDialogs: DialogEvent[] = [];
  private raisedDialogs: DialogEvent[] = [];
  /** The page's leaked captcha answer (#ver); null = the site scheme
   * changed and there is nothing to auto-solve. */
  verValue: string | null = null;
  /** Make the #ver read itself throw (a pre-click driver failure). */
  failVerRead = false;
  /** Which banner the site flashes after the Get OTP click (success is
   * SILENT on IREPS — only the banner distinguishes it). */
  bannerAfterClick: "S" | "E" | null = null;
  private activeBanner: "S" | "E" | null = null;
  /** Make the next fill() throw (a pre-click driver failure). */
  failNextFill = false;
  otpVisible = true;
  pageText = "";
  titleValue = "IREPS";
  captchaSrc = "data:image/png;base64,YWJj";
  async url(): Promise<string> {
    return "https://www.ireps.gov.in/epsn/guestLogin.do";
  }
  async title(): Promise<string> {
    return this.titleValue;
  }
  async goto(url: string): Promise<void> {
    this.actions.push(`goto:${url}`);
  }
  async fill(selector: string, value?: string): Promise<void> {
    if (this.failNextFill) {
      this.failNextFill = false;
      throw new Error("fill: timeout 10000ms exceeded");
    }
    this.actions.push(`fill:${selector}${value ? `=${value}` : ""}`);
  }
  async click(selector: string): Promise<void> {
    this.actions.push(`click:${selector}`);
  }
  async getAttribute(selector: string): Promise<string | null> {
    return selector.includes("imgCaptcha") ? this.captchaSrc : null;
  }
  async isVisible(selector: string): Promise<boolean> {
    if (selector === "#alcS") {
      return this.activeBanner === "S";
    }
    if (selector === "#alcE") {
      return this.activeBanner === "E";
    }
    return selector === "#otp" ? this.otpVisible : true;
  }
  /** Simulate the broken/error page the live tunnel failure produced:
   * text() resolves undefined despite the seam's string promise. */
  textReturnsUndefined = false;
  async text(): Promise<string> {
    return (this.textReturnsUndefined ? undefined : this.pageText) as string;
  }
  async evaluate<T>(script: string): Promise<T> {
    if (script.includes("getElementById('ver')")) {
      if (this.failVerRead) {
        throw new Error("evaluate: protocol error");
      }
      return this.verValue as T;
    }
    this.raisedDialogs.push(...this.scriptedDialogs);
    if (script.includes("sendOTP")) {
      this.actions.push("click:getOtp");
      if (this.bannerAfterClick) {
        this.activeBanner = this.bannerAfterClick;
      }
    }
    if (script.includes("#submit")) {
      this.actions.push("click:submit");
    }
    return undefined as T;
  }
  async drainDialogs(): Promise<DialogEvent[]> {
    const out = this.raisedDialogs;
    this.raisedDialogs = [];
    return out;
  }
  async screenshot(): Promise<Buffer> {
    return Buffer.from("fake-png-bytes");
  }
  async waitFor(): Promise<void> {}
}

describe("ireps adapter: Get OTP dialog classification", () => {
  async function submitCaptchaWithDialog(
    message: string | null
  ): Promise<CaptchaSubmitOutcome> {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    if (message !== null) {
      page.scriptedDialogs = [{ type: "alert", message }];
    }
    return adapter.submitCaptcha(page, "xyz");
  }

  it("the calibration sample — wrong verification code → rejected, message relayed, budget refunded", async () => {
    const out = await submitCaptchaWithDialog(
      "you have entered wrong verification code."
    );
    expect(out.accepted).toBe(false);
    expect(out.otpSent).toBe(false);
    expect(out.reason).toContain("you have entered wrong verification code.");
  });

  it("an OTP-sent dialog → accepted (the case the pre-fix code could never see)", async () => {
    const out = await submitCaptchaWithDialog(
      "OTP has been sent to your registered mobile number"
    );
    expect(out.accepted).toBe(true);
    expect(out.otpSent).toBe(true);
  });

  it("'OTP has ALREADY been sent' is a SEND, not a throttle — a throttle refund must never eat a real send", async () => {
    const out = await submitCaptchaWithDialog(
      "OTP has already been sent to your registered mobile number"
    );
    expect(out.accepted).toBe(true);
    expect(out.otpSent).toBe(true);
  });

  it("'could not be sent' is a rejection, not a sent match", async () => {
    const out = await submitCaptchaWithDialog(
      "Limit exceeded, OTP could not be sent"
    );
    expect(out.accepted).toBe(false);
    expect(out.otpSent).toBe(false);
    expect(out.reason).toContain("could not be sent");
  });

  it("a throttle dialog → rejected as no-send with the site's words", async () => {
    const out = await submitCaptchaWithDialog(
      "You have already requested OTP two times. Please try after one hour."
    );
    expect(out.accepted).toBe(false);
    expect(out.otpSent).toBe(false);
    expect(out.reason).toContain("already requested OTP");
  });

  it("an unrecognized dialog → honest relay, never guessed success", async () => {
    const out = await submitCaptchaWithDialog("Session validated");
    expect(out.accepted).toBe(false);
    expect(out.reason).toContain("Session validated");
    expect(out.reason).toContain("unrecognized");
    expect(out.otpSent).toBeUndefined();
  });

  it("no dialog and no DOM change → an honest no-answer reason (the old silent lie is gone)", async () => {
    const out = await submitCaptchaWithDialog(null);
    expect(out.accepted).toBe(false);
    expect(out.reason).toMatch(/no answer/);
    expect(out.otpSent).toBeUndefined();
  });

  it("a failure BEFORE the Get OTP click is a typed miss with a budget refund, not a throw", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.failNextFill = true;
    const out = await adapter.submitCaptcha(page, "xyz");
    expect(out.accepted).toBe(false);
    expect(out.otpSent).toBe(false);
    expect(out.reason).toContain("before the otp request");
  });

  it("SUCCESS IS SILENT: no dialog, #alcS banner flash → accepted (the user's actual bug)", async () => {
    const out = await submitCaptchaWithDialog(null);
    // Same page as the no-answer test — but the site flashes the success
    // banner instead of staying inert.
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.bannerAfterClick = "S";
    const bannerOut = await adapter.submitCaptcha(page, "xyz");
    expect(bannerOut.accepted).toBe(true);
    expect(bannerOut.otpSent).toBe(true);
    // And the no-dialog-no-banner shape still reads as unknown, honestly.
    expect(out.accepted).toBe(false);
    expect(out.otpSent).toBeUndefined();
  });

  it("the #alcE error banner (no dialog) → rejected as a provable no-send", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.bannerAfterClick = "E";
    const out = await adapter.submitCaptcha(page, "xyz");
    expect(out.accepted).toBe(false);
    expect(out.otpSent).toBe(false);
    expect(out.reason).toContain("error banner");
  });
});

describe("ireps adapter: captcha auto-solve (#ver leak)", () => {
  it("returns null when the page carries no #ver (site scheme changed) — human relay stays", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.verValue = null;
    expect(await adapter.autoSolveCaptcha?.(page)).toBeNull();
  });

  it("reads #ver, fills it, clicks Get OTP — success banner → accepted with no human", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.verValue = "bf87d";
    page.bannerAfterClick = "S";
    const out = await adapter.autoSolveCaptcha?.(page);
    expect(out).not.toBeNull();
    expect(out?.accepted).toBe(true);
    expect(out?.otpSent).toBe(true);
    expect(page.actions).toContain("fill:#verification=bf87d");
    expect(page.actions).toContain("click:getOtp");
  });

  it("a wrong-code dialog on auto-solve → provable no-send (budget-safe)", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.verValue = "bf87d";
    page.scriptedDialogs = [
      { type: "alert", message: "you have entered wrong verification code." },
    ];
    const out = await adapter.autoSolveCaptcha?.(page);
    expect(out?.accepted).toBe(false);
    expect(out?.otpSent).toBe(false);
  });

  it("a #ver-read THROW is a typed pre-click miss with refund, not a relay-level throw", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.verValue = "bf87d";
    page.failVerRead = true;
    const out = await adapter.autoSolveCaptcha?.(page);
    expect(out?.accepted).toBe(false);
    expect(out?.otpSent).toBe(false);
    expect(out?.reason).toContain("before the otp request");
  });
});

describe("ireps adapter: OTP submit dialog classification", () => {
  it("a BROKEN page (text() undefined after a tunnel failure) → typed rejection, never a TypeError crash", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    page.textReturnsUndefined = true;
    page.otpVisible = true; // navigation never happened; field still there
    const out = await adapter.submitOtp(page, "123456", "9999999999");
    expect(out.accepted).toBe(false);
    expect(out.reason).toBe("otp rejected");
  });

  it("a wrong-OTP dialog → rejected with the site's own message", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    page.scriptedDialogs = [
      { type: "alert", message: "you have entered wrong OTP" },
    ];
    page.otpVisible = true;
    const out = await adapter.submitOtp(page, "000000", "9999999999");
    expect(out.accepted).toBe(false);
    expect(out.reason).toContain("you have entered wrong OTP");
  });

  it("the OTP field gone (navigation to the tender page) → accepted, and the leg NAVIGATES before filling (the about:blank regression)", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    page.otpVisible = false;
    const out = await adapter.submitOtp(page, "123456", "9999999999");
    expect(out.accepted).toBe(true);
    const gotoAt = page.actions.indexOf(
      "goto:https://www.ireps.gov.in/epsn/guestLogin.do"
    );
    const fillAt = page.actions.findIndex((a) => a.startsWith("fill:#otp"));
    expect(gotoAt).toBeGreaterThanOrEqual(0);
    expect(fillAt).toBeGreaterThan(gotoAt);
  });

  it("refills #mobileNo AND #verification from the fresh page before submitting — doGuestSubmit checks mobile FIRST, then the captcha, on every load", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    page.verValue = "ab12c";
    page.otpVisible = false;
    const out = await adapter.submitOtp(page, "123456", "9999999999");
    expect(out.accepted).toBe(true);
    const mobileFillAt = page.actions.findIndex((a) =>
      a.startsWith("fill:#mobileNo")
    );
    const verFillAt = page.actions.indexOf("fill:#verification=ab12c");
    const otpFillAt = page.actions.findIndex((a) => a.startsWith("fill:#otp"));
    const clickAt = page.actions.indexOf("click:submit");
    expect(mobileFillAt).toBeGreaterThanOrEqual(0);
    expect(verFillAt).toBeGreaterThan(mobileFillAt);
    expect(otpFillAt).toBeGreaterThan(verFillAt);
    expect(clickAt).toBeGreaterThan(otpFillAt);
  });
});

describe("ireps adapter: isLoggedIn title-flip liveness", () => {
  it("the logged-in page KEEPS guestLogin.do but flips the title to 'Search-…' → logged in (the false-expiry fix)", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    page.titleValue =
      "Search-Indian Railways tenders for Goods, Works and Services";
    page.otpVisible = false;
    expect(await adapter.isLoggedIn(page)).toBe(true);
  });

  it("title 'Login-…' → not logged in, even with the page rendering content", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    page.titleValue =
      "Login-Indian Railways tenders for Goods, Works and Services";
    expect(await adapter.isLoggedIn(page)).toBe(false);
  });

  it("a broken page (no title, no text) → NOT logged in (positive evidence only)", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    page.titleValue = "";
    page.pageText = "";
    page.otpVisible = false;
    expect(await adapter.isLoggedIn(page)).toBe(false);
  });
});

describe("ireps adapter: stale-captcha arm (src regenerated)", () => {
  it("a changed captcha src → provable no-send + captchaStale (never hand the old image to a human)", async () => {
    const adapter = createIrepsAdapter();
    const page = new StaticPage();
    await adapter.startLogin(page, "9999999999");
    page.captchaSrc = "data:image/png;base64,REGENERATED"; // src moved post-start
    const out = await adapter.submitCaptcha(page, "xyz");
    expect(out.accepted).toBe(false);
    expect(out.otpSent).toBe(false);
    expect(out.captchaStale).toBe(true);
    expect(out.reason).toContain("new captcha");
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

  it("POST /fetch applies actions (fill/click) and reports actionsApplied", async () => {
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
        body: JSON.stringify({
          url: "https://www.ireps.gov.in/epsn/anonymSearch.do",
          actions: [
            { type: "fill", selector: "#searchtext", value: "signalling" },
            { type: "click", selector: "input[value='Show Results']" },
          ],
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        outcome: string;
        content: string;
        actionsApplied?: string[];
      };
      expect(body.outcome).toBe("ok");
      expect(body.actionsApplied).toEqual(["fill", "click"]);
      const page = driver.pages[0];
      if (!page) {
        throw new Error("no page captured");
      }
      // Fill is JS-set now (hidden-input support) — the FakePage records
      // evaluate scripts containing dispatchEvent as jsfill.
      expect(page.actions).toContain("jsfill");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("a click that NAVIGATES counts as applied — destroyed-context errors are success, and the new page's text is read", async () => {
    const driver = fakeDriver(() => ({ kind: "loggedIn" }));
    const server = createAppServer(driver, new Map());
    await new Promise<void>((resolve) => server.listen(0, () => resolve()));
    const addr = server.address();
    if (addr === null || typeof addr === "string") {
      throw new Error("tcp expected");
    }
    const base = `http://127.0.0.1:${addr.port}`;
    // Arm every page the driver creates (each /fetch makes a fresh FakePage).
    const origWithSession: typeof driver.withSession =
      driver.withSession.bind(driver);
    driver.withSession = ((fn, opts) =>
      origWithSession((page, capture) => {
        const fp = page as FakePage;
        fp.destroyContextOnNextEvaluate = true;
        fp.afterNavigationText = "IANA coordinate page after navigation";
        return fn(page, capture);
      }, opts)) as typeof driver.withSession;
    try {
      const res = await fetch(`${base}/fetch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: "https://example.com/",
          actions: [{ type: "click", selector: "a" }],
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        outcome: string;
        content: string;
        actionsApplied?: string[];
      };
      expect(body.outcome).toBe("ok");
      expect(body.actionsApplied).toEqual(["click"]);
      expect(body.content).toContain("after navigation");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("POST /fetch drops malformed actions and still returns the plain page", async () => {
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
        body: JSON.stringify({
          url: "https://example.com/page",
          actions: [
            { type: "fill", selector: "#a" }, // fill without value → dropped
            { type: "hover", selector: "#b" }, // unknown type → dropped
            "garbage",
          ],
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        outcome: string;
        actionsApplied?: string[];
      };
      expect(body.outcome).toBe("ok");
      expect(body.actionsApplied).toBeUndefined();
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
