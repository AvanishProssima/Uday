import type { CaptchaImage, SiteAdapter } from "./adapters.js";
import {
  type BrowserDriver,
  errorText,
  type PageHandle,
  type SessionState,
} from "./driver.js";
import { log, logError } from "./logger.js";

/**
 * The login relay state machine (#207). One instance per site, guarded by a
 * per-site mutex — concurrent agents can never race a relay.
 *
 * Session strategy (probe-validated): the captcha leg holds ONE live page
 * in the background (the captcha is bound to a single page load, so the
 * relay parks the browser between login_start and the captcha submit);
 * everything else runs as short hydrated sessions restored from the jar.
 * The jar is memory-only in v1: nothing is persisted anywhere, so there is
 * nothing at rest to encrypt or leak — the cost is one fresh relay after a
 * task restart (rare, and the agent handles it by design). A durable
 * encrypted jar is a deliberate follow-up, not a silent gap.
 */

export type LoginState =
  | "none"
  | "awaiting_captcha"
  | "awaiting_otp"
  | "logged_in"
  | "login_failed"
  | "expired";

export interface LoginStatus {
  state: LoginState;
  lastLoggedInAt?: string | null;
  reason?: string;
  /** The site's hourly OTP budget is spent — surfaced so the agent can tell
   * the user to wait instead of retrying (the ticket's "warn" half). */
  otpBudgetExhausted?: boolean;
}

export interface CaptchaResult extends LoginStatus {
  captcha?: { mimeType: string; data: string };
}

const OTP_WINDOW_MS = 60 * 60 * 1000; // IREPS: "request OTP two times in an hour"
const OTP_MAX_PER_WINDOW = 2;

interface LiveWindow {
  page: PageHandle;
  capture: () => Promise<SessionState | null>;
  expiresAt: number;
}

export class LoginRelay {
  private readonly driver: BrowserDriver;
  private readonly site: string;
  private readonly adapter: SiteAdapter;
  private readonly captchaWindowMs: number;
  private readonly otpRequests: number[] = [];
  private readonly jar = new Map<"state", SessionState>();
  private state: LoginState = "none";
  private lastLoggedInAt: string | null = null;
  private reason: string | undefined;
  private live: LiveWindow | null = null;
  private liveResolve: (() => void) | null = null;
  private liveSweeper: ReturnType<typeof setInterval> | null = null;
  private mutex: Promise<unknown> = Promise.resolve();
  /** The mobile the CURRENT login flow started with (caller data, set by
   * start()) — replayed to submitOtp because only cookies survive the
   * hydrated session and the site re-validates the mobile on OTP submit. */
  private flowMobile: string | null = null;

  constructor(opts: {
    driver: BrowserDriver;
    site: string;
    adapter: SiteAdapter;
    captchaWindowMs: number;
  }) {
    this.driver = opts.driver;
    this.site = opts.site;
    this.adapter = opts.adapter;
    this.captchaWindowMs = opts.captchaWindowMs;
    this.startLiveSweeper();
  }

  /** Serializes every mutating relay call per site. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutex.then(fn, fn);
    this.mutex = run.catch(() => undefined);
    return run;
  }

  status(): LoginStatus {
    return {
      state: this.state,
      lastLoggedInAt: this.lastLoggedInAt,
      ...(this.reason ? { reason: this.reason } : {}),
      otpBudgetExhausted: this.otpBudgetExhausted(),
    };
  }

  /** The stored session, for hydrated non-login sessions. Miss = not logged in. */
  sessionState(): SessionState | null {
    return this.jar.get("state") ?? null;
  }

  /** The site's login domain (suffix match target for URL hydration). */
  get domain(): string {
    return this.adapter.loginDomain;
  }

  /** True when this relay holds a stored session worth hydrating. */
  hasSession(): boolean {
    return this.jar.has("state");
  }

  /** Drops the live window; resolves the parked browser session cleanly. */
  private closeLive(): void {
    this.live = null;
    const resolve = this.liveResolve;
    this.liveResolve = null;
    resolve?.();
  }

  /** The expiry sweeper starts with the relay — a parked captcha window
   * must always have a reaper, even if the submit never arrives. */
  private startLiveSweeper(): void {
    if (this.liveSweeper) {
      return;
    }
    this.liveSweeper = setInterval(() => {
      if (this.live && Date.now() > this.live.expiresAt) {
        if (this.state === "awaiting_captcha") {
          this.state = "none";
          this.reason = "captcha window expired — call login start again";
        }
        log({
          msg: "login relay: live captcha window expired",
          site: this.site,
        });
        this.closeLive();
      }
    }, 5_000);
    this.liveSweeper.unref();
  }

  /** Undoes the consumeOtpBudget() charge made by THIS submit — valid only
   * under the exclusive() mutex, before any other submit can interleave. */
  private refundOtpBudget(): void {
    this.otpRequests.pop();
  }

  /** True when the site's hourly OTP budget still allows a request. */
  private consumeOtpBudget(): boolean {
    const now = Date.now();
    while (true) {
      const oldest = this.otpRequests[0];
      if (oldest === undefined || now - oldest <= OTP_WINDOW_MS) {
        break;
      }
      this.otpRequests.shift();
    }
    if (this.otpRequests.length >= OTP_MAX_PER_WINDOW) {
      return false;
    }
    this.otpRequests.push(now);
    return true;
  }

  otpBudgetExhausted(): boolean {
    const now = Date.now();
    return (
      this.otpRequests.filter((t) => now - t <= OTP_WINDOW_MS).length >=
      OTP_MAX_PER_WINDOW
    );
  }

  /**
   * Opens the login page, captures the captcha, and PARKS the browser in
   * the background for the captcha submit — UNLESS the adapter can
   * auto-solve the captcha from the page itself (IREPS leaks the answer in
   * a hidden field), in which case the Get OTP click happens right here,
   * the relay jumps straight to awaiting_otp, and the human never sees a
   * captcha. `solve: "human"` opts OUT of the fast path entirely: the
   * captcha image is always parked for a human to read (the OTP budget is
   * untouched by start — the human submit spends it).
   *
   * `mobile` is CALLER data (the agent collects it from the user per
   * login): it fills the login form now and is replayed to submitOtp —
   * only cookies survive hydration, and the site's OTP submit re-validates
   * the mobile field.
   */
  start(opts: {
    mobile: string;
    solve?: "auto" | "human";
  }): Promise<CaptchaResult> {
    const solve = opts.solve ?? "auto";
    const mobile = opts.mobile;
    return this.exclusive(async () => {
      this.flowMobile = mobile;
      if (this.live) {
        this.closeLive();
      }
      const captchaReady = new Promise<CaptchaImage | null>(
        (resolve, reject) => {
          this.captchaResolve = resolve;
          this.captchaReject = reject;
        }
      );
      // Held session, running in the background until submitCaptcha (or the
      // expiry sweeper, or the plan cap) resolves the park.
      void this.driver
        .withSession(async (page, capture) => {
          try {
            const image = await this.adapter.startLogin(page, mobile);
            // Fast path first: solve + click while the page is live. Only
            // attempt when the caller did not ask for the human relay and
            // the hourly budget allows a real Get OTP click.
            if (
              solve === "auto" &&
              this.adapter.autoSolveCaptcha &&
              this.consumeOtpBudget()
            ) {
              const outcome = await this.adapter.autoSolveCaptcha(page);
              if (outcome === null) {
                // Auto-solve not possible on this page — nothing was clicked.
                this.refundOtpBudget();
                this.reason = undefined;
              } else {
                if (outcome.otpSent === false) {
                  this.refundOtpBudget();
                }
                if (outcome.accepted) {
                  const state = await capture();
                  if (state) {
                    this.jar.set("state", state);
                  }
                  this.state = "awaiting_otp";
                  this.reason = undefined;
                  this.captchaResolve?.(null);
                  return; // nothing to park — the captcha leg is DONE
                }
                if (outcome.captchaStale) {
                  // The page's captcha regenerated — the start-time image is
                  // stale; never park it for a human retry on the same page.
                  this.state = "login_failed";
                  this.reason = outcome.reason;
                  this.captchaResolve?.(null);
                  return;
                }
                if (outcome.otpSent !== false) {
                  // Unknown outcome: never re-click the same page on a guess.
                  this.state = "login_failed";
                  this.reason = outcome.reason ?? "captcha auto-solve failed";
                  this.captchaResolve?.(null);
                  return;
                }
                // Provably nothing sent (wrong code / throttle / pre-click
                // failure): the human relay on the same page is a safe
                // retry — the captcha image and answer survive a rejected
                // attempt.
                this.reason = outcome.reason;
              }
            } else {
              this.reason = undefined;
            }
            this.live = {
              page,
              capture,
              expiresAt: Date.now() + this.captchaWindowMs,
            };
            this.state = "awaiting_captcha";
            this.captchaResolve?.(image);
            await new Promise<void>((resolve) => {
              this.liveResolve = resolve;
            });
          } catch (error) {
            this.captchaReject?.(error);
            throw error;
          }
        })
        .catch((error) => {
          logError({
            msg: "login relay: held session ended",
            site: this.site,
            error: errorText(error),
          });
        });
      try {
        const captcha = await captchaReady;
        this.captchaResolve = null;
        this.captchaReject = null;
        return captcha ? { ...this.status(), captcha } : this.status();
      } catch (error) {
        this.captchaResolve = null;
        this.captchaReject = null;
        this.state = "login_failed";
        this.reason = errorText(error);
        logError({
          msg: "login relay start failed",
          site: this.site,
          error: this.reason,
        });
        return this.status();
      }
    });
  }

  private captchaResolve: ((image: CaptchaImage | null) => void) | null = null;
  private captchaReject: ((error: unknown) => void) | null = null;

  async submitCaptcha(captchaText: string): Promise<LoginStatus> {
    return this.exclusive(async () => {
      if (this.state !== "awaiting_captcha" || !this.live) {
        return {
          state: this.state,
          reason:
            this.reason ?? "no captcha in flight — call login start first",
        };
      }
      if (Date.now() > this.live.expiresAt) {
        this.state = "none";
        this.reason = "captcha window expired — call login start again";
        this.closeLive();
        return this.status();
      }
      if (!this.consumeOtpBudget()) {
        // Never click Get OTP when the site's hourly budget is spent.
        this.state = "login_failed";
        this.reason =
          "otp budget exhausted — the site allows two OTP requests per hour";
        this.closeLive();
        return this.status();
      }
      try {
        const outcome = await this.adapter.submitCaptcha(
          this.live.page,
          captchaText
        );
        if (outcome.otpSent === false) {
          // The site provably did NOT send an OTP (wrong captcha, throttle,
          // failed-before-the-click): only real sends may consume the hourly
          // budget — misread captchas are the expected human case and must
          // stay free to retry.
          this.refundOtpBudget();
        }
        const state = await this.live.capture();
        if (state) {
          this.jar.set("state", state);
        }
        if (outcome.accepted) {
          this.state = "awaiting_otp";
          this.reason = undefined;
        } else {
          // A rejected captcha needs a FRESH page (the image is per-load).
          this.state = "none";
          this.reason = outcome.reason;
        }
      } catch (error) {
        // If the sweeper closed the window mid-action the state is already
        // "none" — keep it and only record what happened.
        this.state = this.live ? "login_failed" : this.state;
        this.reason = errorText(error);
        logError({
          msg: "login relay captcha submit failed",
          site: this.site,
          error: this.reason,
        });
      } finally {
        this.closeLive();
      }
      return this.status();
    });
  }

  async submitOtp(otp: string): Promise<LoginStatus> {
    return this.exclusive(async () => {
      if (this.state !== "awaiting_otp") {
        return {
          state: this.state,
          reason: this.reason ?? `not awaiting an otp (state: ${this.state})`,
        };
      }
      try {
        const outcome = await this.driver.withSession(
          async (page, capture) => {
            const result = await this.adapter.submitOtp(
              page,
              otp,
              this.flowMobile ?? ""
            );
            if (result.accepted) {
              const state = await capture();
              if (state) {
                this.jar.set("state", state);
              }
            }
            return result;
          },
          { storageState: this.jar.get("state") ?? null }
        );
        if (outcome.accepted) {
          this.state = "logged_in";
          this.lastLoggedInAt = new Date().toISOString();
          this.reason = undefined;
        } else {
          this.state = "login_failed";
          this.reason = outcome.reason;
        }
      } catch (error) {
        this.state = "login_failed";
        this.reason = errorText(error);
        logError({
          msg: "login relay otp submit failed",
          site: this.site,
          error: this.reason,
        });
      }
      return this.status();
    });
  }

  /** Checks the stored session's liveness; expires it if the site dropped it. */
  async verify(): Promise<LoginStatus> {
    if (this.state !== "logged_in") {
      return this.status();
    }
    return this.exclusive(async () => {
      try {
        const alive = await this.driver.withSession(
          async (page) => this.adapter.isLoggedIn(page),
          { storageState: this.jar.get("state") ?? null }
        );
        if (!alive) {
          this.state = "expired";
          this.jar.delete("state");
          this.reason = "the site session expired — run the login relay again";
        }
      } catch (error) {
        // Verification failures are reported, never fatal to the state.
        this.reason = `verify failed: ${errorText(error)}`;
      }
      return this.status();
    });
  }

  /** Hydrated session runner for the non-login endpoints (#208 fetch/search). */
  withLoginSession<T>(fn: (page: PageHandle) => Promise<T>): Promise<T> {
    return this.driver.withSession(fn, {
      storageState: this.jar.get("state") ?? null,
    });
  }
}
