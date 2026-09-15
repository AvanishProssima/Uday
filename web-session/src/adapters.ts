import type { PageHandle, SessionState } from "./driver.js";

/**
 * Site login adapters: the per-site flow definitions behind the login relay.
 * v1 ships IREPS; a new site is one adapter object, nothing else changes.
 *
 * Probe-verified facts baked into the ireps adapter (2026-09-14,
 * .scratch/ireps-proto): the captcha is a base64 data-URI bound to ONE page
 * load (so the relay must hold the live page across start→captcha-submit),
 * "Get OTP" is input[onclick*=sendOTP], and OTP submits against the same
 * server-side session (JSESSIONID) — which is what makes the per-request
 * hydrated pattern work for the OTP leg.
 */

export interface CaptchaImage {
  mimeType: string;
  data: string; // base64
}

export interface SiteAdapter {
  /** The domain whose URLs hydrate this site's stored session (suffix
   * match, subdomain-inclusive). */
  readonly loginDomain: string;
  /** Opens the login page and prepares it for the captcha (fills mobile etc). */
  startLogin(page: PageHandle): Promise<CaptchaImage>;
  /**
   * Submits the captcha ON THE LIVE PAGE from startLogin and requests the
   * OTP. Resolves {accepted:true} when the site moved to the OTP step.
   */
  submitCaptcha(
    page: PageHandle,
    captchaText: string
  ): Promise<{ accepted: boolean; reason?: string }>;
  /** Submits the OTP on a freshly hydrated session. */
  submitOtp(
    page: PageHandle,
    otp: string
  ): Promise<{ accepted: boolean; reason?: string }>;
  /**
   * Cheap liveness check on a hydrated session: did the stored session
   * survive (still logged in) or has it expired?
   */
  isLoggedIn(page: PageHandle): Promise<boolean>;
}

const DATA_URI_PREFIX = "data:";

async function captchaFromDataUri(page: PageHandle): Promise<CaptchaImage> {
  const src = await page.getAttribute("img#imgCaptcha", "src");
  if (!src || !src.startsWith(DATA_URI_PREFIX)) {
    throw new Error("ireps: captcha image not found on the login page");
  }
  const comma = src.indexOf(",");
  const meta = src.slice(DATA_URI_PREFIX.length, comma);
  const mimeType = meta.split(";")[0] || "image/png";
  return { mimeType, data: src.slice(comma + 1) };
}

// Narrow, specific markers — whole-page /invalid/ style regexes false-positive
// on footer text and would burn the OTP budget on nothing.
const OTP_ACCEPTED = /please enter today'?s otp/i;
const CAPTCHA_REJECTED =
  /invalid (captcha|verification)|wrong (captcha|verification)|captcha.{0,20}not match/i;

export function createIrepsAdapter(mobile: string): SiteAdapter {
  if (!mobile) {
    throw new Error("ireps adapter requires a configured mobile number");
  }
  let captchaSrcAtStart: string | null = null;
  return {
    loginDomain: "ireps.gov.in",
    async startLogin(page) {
      await page.goto("https://www.ireps.gov.in/epsn/guestLogin.do");
      await page.waitFor(2_500);
      await page.fill("#mobileNo", mobile);
      const captcha = await captchaFromDataUri(page);
      // A REJECTED captcha reloads the form with a NEW captcha image — a
      // changed src is selector-grade rejection evidence, stronger than text.
      captchaSrcAtStart = await page.getAttribute("img#imgCaptcha", "src");
      return captcha;
    },

    async submitCaptcha(page, captchaText) {
      await page.fill("#verification", captchaText);
      // DOM-click: the page embeds duplicate copies of the form and the
      // first locator match is usually a hidden one (probe step5c).
      await page.evaluate(
        `(() => { const b = document.querySelectorAll("input[onclick*='sendOTP']"); const v = Array.from(b).find(x => x.offsetParent) || b[0]; v.click(); })()`
      );
      await page.waitFor(4_000);
      const [text, srcNow] = await Promise.all([
        page.text(),
        page.getAttribute("img#imgCaptcha", "src"),
      ]);
      if (srcNow && captchaSrcAtStart && srcNow !== captchaSrcAtStart) {
        return {
          accepted: false,
          reason: "captcha rejected (new captcha issued)",
        };
      }
      if (OTP_ACCEPTED.test(text)) {
        return { accepted: true };
      }
      if (CAPTCHA_REJECTED.test(text)) {
        return { accepted: false, reason: "captcha rejected" };
      }
      // The site fails silently on a bad captcha: the form just stays.
      return { accepted: false, reason: "captcha rejected (no OTP step)" };
    },

    async submitOtp(page, otp) {
      await page.fill("#otp", otp);
      await page.evaluate(
        `(() => { const b = document.querySelectorAll("#submit"); const v = Array.from(b).find(x => x.offsetParent) || b[0]; v.click(); })()`
      );
      await page.waitFor(5_000);
      const otpVisible = await page.isVisible("#otp");
      // On success IREPS keeps the guestLogin.do URL but renders the tender
      // search page (probe evidence) — the OTP field disappearing is the
      // stable marker.
      if (!otpVisible) {
        return { accepted: true };
      }
      const text = await page.text();
      const mismatch = text.match(
        /(invalid|wrong|not match|expired)[^.]{0,60}/i
      );
      return {
        accepted: false,
        reason: mismatch?.[0]?.trim() ?? "otp rejected",
      };
    },

    async isLoggedIn(page) {
      await page.goto("https://www.ireps.gov.in/epsn/guestLogin.do");
      await page.waitFor(2_000);
      // Positive evidence only: the login form (mobile/captcha fields)
      // means NOT logged in; a logged-in session renders the tender search
      // content instead. A blank/error page must read NOT logged in.
      const loginFormVisible =
        (await page.isVisible("#mobileNo")) || (await page.isVisible("#otp"));
      if (loginFormVisible) {
        return false;
      }
      const text = await page.text();
      return /tender|search/i.test(text);
    },
  };
}
