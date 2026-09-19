import type { DialogEvent, PageHandle, SessionState } from "./driver.js";
import { errorText } from "./driver.js";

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
 *
 * Calibration facts (2026-09-15, .scratch/ireps-proto calibrate3+4, and
 * the page's own JS read from the live source):
 *   - The captcha is validated CLIENT-SIDE: validateCaptcha() compares the
 *     hidden #ver field against #verification and alerts "you have entered
 *     wrong verification code." on mismatch. #ver is generated in-page by
 *     random_imglink() and the img#imgCaptcha data-URI image renders
 *     EXACTLY the #ver string (verified live: image "bf87d" == #ver
 *     "bf87d") — the answer is readable from the DOM, no OCR needed.
 *   - On a CORRECT captcha the Get OTP success handler is SILENT: no alert;
 *     it flashes the hidden #alcS banner for 5 seconds (sendOTP's success
 *     function: $("#alcS").show(); setTimeout(hide, 5000)). Failures alert
 *     (wrong code client-side; "Maximum OTP limit exceeded." / blocked /
 *     generic error from the AJAX arms) and several also flash #alcE.
 *   - doGuestSubmit (the OTP leg) re-runs validateCaptcha() client-side on
 *     EVERY page load, so a fresh hydrated page must refill #verification
 *     from its OWN #ver before clicking — otherwise it alerts "Please Enter
 *     Verification Code." and never submits. On pass it does a real form
 *     submit (full navigation), so the OTP field disappearing remains the
 *     success marker.
 * Dialogs + banner visibility are therefore the outcome signals; the old
 * text heuristics stay as last-resort fallbacks.
 */

export interface CaptchaImage {
  mimeType: string;
  data: string; // base64
}

export interface CaptchaSubmitOutcome {
  accepted: boolean;
  reason?: string;
  /** True when the site provably accepted the Get OTP request (an SMS is
   * on its way); false when it provably did NOT send (wrong captcha,
   * throttle) — the relay refunds the hourly budget only on false.
   * Undefined when we could not tell (no dialog, no DOM evidence). */
  otpSent?: boolean;
  /** The page's captcha REGENERATED (src changed): the image captured at
   * start is stale — the relay must never hand it to a human retry on the
   * same page. */
  captchaStale?: boolean;
}

export interface SiteAdapter {
  /** The domain whose URLs hydrate this site's stored session (suffix
   * match, subdomain-inclusive). */
  readonly loginDomain: string;
  /** Opens the login page and prepares it for the captcha. The mobile is
   * CALLER data (the agent collects it from the user per login) — adapters
   * never hold per-user credentials at construction. */
  startLogin(page: PageHandle, mobile: string): Promise<CaptchaImage>;
  /**
   * Optional fast path: when the site leaks its captcha answer into the
   * DOM (IREPS: hidden #ver), solve + submit the captcha RIGHT AFTER
   * startLogin on the same live page — the human never sees a captcha.
   * Returns null when auto-solving is not possible on this page (answer
   * absent): the caller falls back to the human captcha relay.
   */
  autoSolveCaptcha?(page: PageHandle): Promise<CaptchaSubmitOutcome | null>;
  /**
   * Submits the captcha ON THE LIVE PAGE from startLogin and requests the
   * OTP. Resolves {accepted:true} when the site moved to the OTP step.
   */
  submitCaptcha(
    page: PageHandle,
    captchaText: string
  ): Promise<CaptchaSubmitOutcome>;
  /** Submits the OTP on a freshly hydrated session. The mobile rides along:
   * only cookies survive hydration, and the site's submit validates the
   * mobile field first (IREPS's doGuestSubmit). */
  submitOtp(
    page: PageHandle,
    otp: string,
    mobile: string
  ): Promise<{ accepted: boolean; reason?: string }>;
  /**
   * Cheap liveness check on a hydrated session: did the stored session
   * survive (still logged in) or has it expired?
   */
  isLoggedIn(page: PageHandle): Promise<boolean>;
}

const DATA_URI_PREFIX = "data:";
const IREPS_LOGIN_URL = "https://www.ireps.gov.in/epsn/guestLogin.do";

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

// --- Dialog classification (the PRIMARY outcome signal) ---------------------
// Order matters, and each rung exists to protect the one below it:
//   rejected (negative wording) → "invalid otp, try again" must not read as
//     a throttle;
//   not-sent (explicit send failure) → "otp could not be sent" must not
//     match the sent pattern below;
//   sent (a real send) → "OTP has ALREADY been sent" IS a send and must not
//     read as a throttle (the refund on throttle would then eat a real one);
//   throttled (the site refused to send) — everything else is "unknown",
//   never guessed into success.
const DIALOG_REJECTED =
  /\b(wrong|invalid|incorrect|not\s*match|mismatch|expired)\b/i;
const DIALOG_NOT_SENT =
  /\b(?:not|cannot|could\s+not|failed\s+to|unable\s+to)\s+(?:be\s+)?(?:sent|generated?)\b/i;
const DIALOG_OTP_SENT =
  /\b(?:otp|password)\b[^.]{0,80}\b(?:has\s+been\s+)?(?:sent|generated?)\b|\b(?:sent|generated?)\b[^.]{0,60}\b(?:otp|to\s+your\s+(?:registered\s+)?mobile)\b/i;
const DIALOG_THROTTLED =
  /\b(already|limit|exceed|maximum|try\s+(?:after|later|again)|wait\s+for)\b/i;

export type LoginDialogVerdict =
  | { kind: "rejected"; message: string }
  | { kind: "throttled"; message: string }
  | { kind: "sent"; message: string }
  | { kind: "unknown"; message: string };

/** Classifies the LAST dialog a site raised (the final word on the action).
 * Null when no dialog was captured — the caller falls back to DOM evidence. */
export function classifyLoginDialog(
  dialogs: DialogEvent[]
): LoginDialogVerdict | null {
  const last = dialogs[dialogs.length - 1];
  if (!last) {
    return null;
  }
  const message = last.message.trim();
  if (DIALOG_REJECTED.test(message) || DIALOG_NOT_SENT.test(message)) {
    return { kind: "rejected", message };
  }
  if (DIALOG_OTP_SENT.test(message)) {
    return { kind: "sent", message };
  }
  if (DIALOG_THROTTLED.test(message)) {
    return { kind: "throttled", message };
  }
  return { kind: "unknown", message };
}

/** The shared shape for a dialog we could not classify: relay the site's own
 * words verbatim, never guess progress — the human can read them and
 * arbitrate. */
function unrecognizedDialogReply(verdict: LoginDialogVerdict): {
  accepted: false;
  reason: string;
} {
  return {
    accepted: false,
    reason: `the site said: "${verdict.message}" (unrecognized reply — not treated as success)`,
  };
}

export function createIrepsAdapter(): SiteAdapter {
  let captchaSrcAtStart: string | null = null;

  /** Reads the page's own captcha answer (hidden #ver, populated by the
   * site's random_imglink() — verified live to match the image exactly). */
  const readCaptchaAnswer = (page: PageHandle): Promise<string | null> =>
    page.evaluate<string | null>(
      `(() => { const v = document.getElementById('ver'); return (v && v.value) ? v.value : null; })()`
    );

  return {
    loginDomain: "ireps.gov.in",
    async startLogin(page, mobile) {
      await page.goto(IREPS_LOGIN_URL);
      await page.waitFor(2_500);
      await page.fill("#mobileNo", mobile);
      const captcha = await captchaFromDataUri(page);
      // A REJECTED captcha reloads the form with a NEW captcha image — a
      // changed src is selector-grade rejection evidence, stronger than text.
      captchaSrcAtStart = await page.getAttribute("img#imgCaptcha", "src");
      return captcha;
    },

    async autoSolveCaptcha(page) {
      try {
        const answer = await readCaptchaAnswer(page);
        if (!answer) {
          // The site changed its scheme (no leaked #ver) — human relay.
          return null;
        }
        await page.fill("#verification", answer);
        await page.drainDialogs();
      } catch (error) {
        // Everything in the try runs BEFORE the Get OTP click: provably
        // nothing was sent — typed miss so the relay refunds the budget.
        return {
          accepted: false,
          otpSent: false,
          reason: `captcha auto-solve failed before the otp request: ${errorText(error)}`,
        };
      }
      return requestOtp(page);
    },

    async submitCaptcha(page, captchaText) {
      try {
        await page.fill("#verification", captchaText);
        // The page has been parked since startLogin — discard anything its
        // JS raised in the meantime so only dialogs from THIS click classify.
        await page.drainDialogs();
      } catch (error) {
        // Failed BEFORE the Get OTP click: provably nothing was sent — a
        // typed miss (not a throw) so the relay refunds the budget.
        return {
          accepted: false,
          otpSent: false,
          reason: `captcha submit failed before the otp request: ${errorText(error)}`,
        };
      }
      return requestOtp(page);
    },

    async submitOtp(page, otp, mobile) {
      // The OTP leg runs on a FRESH hydrated session (per-request pattern):
      // navigate to the login page first — the hydrated JSESSIONID carries
      // the server-side captcha step, so the page renders the OTP form.
      // Without the goto, fill("#otp") targets about:blank and times out.
      await page.goto(IREPS_LOGIN_URL);
      await page.waitFor(2_500);
      // Only cookies survive hydration: doGuestSubmit validates #mobileNo
      // FIRST ("Kindly Enter 'Mobile No.'"), so refill it with the SAME
      // mobile this login started with; the country dial code is
      // server-preselected (91) and survives.
      await page.fill("#mobileNo", mobile);
      // doGuestSubmit then re-runs the CLIENT-SIDE captcha check on every
      // load and this fresh page's #verification is empty — refill it from
      // the page's OWN #ver or the submit alerts "Please Enter Verification
      // Code." and never fires.
      const answer = await readCaptchaAnswer(page);
      if (answer) {
        await page.fill("#verification", answer);
      }
      await page.fill("#otp", otp);
      await page.evaluate(
        `(() => { const b = document.querySelectorAll("#submit"); const v = Array.from(b).find(x => x.offsetParent) || b[0]; v.click(); })()`
      );
      await page.waitFor(5_000);
      const verdict = classifyLoginDialog(await page.drainDialogs());
      if (
        verdict &&
        (verdict.kind === "rejected" || verdict.kind === "throttled")
      ) {
        return {
          accepted: false,
          reason: `the site rejected the otp: "${verdict.message}"`,
        };
      }
      const otpVisible = await page.isVisible("#otp");
      // On success IREPS keeps the guestLogin.do URL but renders the tender
      // search page (probe evidence) — the OTP field disappearing is the
      // stable marker. An explicit rejection dialog outranks it above.
      if (!otpVisible) {
        return { accepted: true };
      }
      if (verdict) {
        return unrecognizedDialogReply(verdict);
      }
      // text() resolves UNDEFINED on a broken/error page (hit live: a
      // Browserless proxy-tunnel failure mid-submit crashed here with a
      // bare TypeError) — coerce, never trust the seam's string promise.
      const text = (await page.text()) ?? "";
      const mismatch = text.match(
        /(invalid|wrong|not match|expired)[^.]{0,60}/i
      );
      return {
        accepted: false,
        reason: mismatch?.[0]?.trim() ?? "otp rejected",
      };
    },

    async isLoggedIn(page) {
      await page.goto(IREPS_LOGIN_URL);
      await page.waitFor(2_000);
      // Ground truth from the logged-in proto (step2_results.json): IREPS
      // KEEPS the guestLogin.do URL after login but flips the document
      // TITLE "Login-Indian Railways…" → "Search-Indian Railways…". The
      // login FORM can still render on the same page, so form visibility
      // alone false-expired live sessions (hit live 2026-09-16) — title
      // first, then the old positive-evidence fallbacks.
      const title = (await page.title()) ?? "";
      if (/login/i.test(title)) {
        return false;
      }
      if (/search|tender/i.test(title)) {
        return true;
      }
      // Title-less/broken pages: the OTP step only renders pre-login.
      if (await page.isVisible("#otp")) {
        return false;
      }
      const text = (await page.text()) ?? "";
      return /tender|search/i.test(text);
    },
  };

  /** Clicks Get OTP and classifies the outcome from every channel the site
   * actually uses: dialogs (failures) and the SUCCESS-ONLY #alcS banner
   * flash — a correct captcha is completely silent on IREPS (no alert), so
   * without the banner poll every accepted captcha read as "unknown". */
  async function requestOtp(page: PageHandle): Promise<CaptchaSubmitOutcome> {
    // DOM-click: the page embeds duplicate copies of the form and the
    // first locator match is usually a hidden one (probe step5c).
    await page.evaluate(
      `(() => { const b = document.querySelectorAll("input[onclick*='sendOTP']"); const v = Array.from(b).find(x => x.offsetParent) || b[0]; v.click(); })()`
    );
    // The AJAX resolves in ~1-4s through the India residential proxy, then
    // the banner hides 5s later — poll so the flash cannot be missed.
    let successBanner = false;
    let errorBanner = false;
    await page.waitFor(1_500);
    for (let i = 0; i < 8 && !successBanner && !errorBanner; i++) {
      if (await page.isVisible("#alcS")) {
        successBanner = true;
        break;
      }
      if (await page.isVisible("#alcE")) {
        errorBanner = true;
        break;
      }
      await page.waitFor(750);
    }
    const verdict = classifyLoginDialog(await page.drainDialogs());
    if (verdict) {
      switch (verdict.kind) {
        case "sent":
          return { accepted: true, otpSent: true };
        case "rejected":
          return {
            accepted: false,
            otpSent: false,
            reason: `the site rejected the captcha: "${verdict.message}"`,
          };
        case "throttled":
          return {
            accepted: false,
            otpSent: false,
            reason: `no otp was sent: "${verdict.message}"`,
          };
        case "unknown":
          return unrecognizedDialogReply(verdict);
        default: {
          const exhaustive: never = verdict;
          throw new Error(
            `unhandled dialog verdict: ${JSON.stringify(exhaustive)}`
          );
        }
      }
    }
    // IREPS's own success signal: the green banner flash, no alert.
    if (successBanner) {
      return { accepted: true, otpSent: true };
    }
    if (errorBanner) {
      return {
        accepted: false,
        otpSent: false,
        reason: "the site showed an error banner",
      };
    }
    const [rawText, srcNow] = await Promise.all([
      page.text(),
      page.getAttribute("img#imgCaptcha", "src"),
    ]);
    const text = rawText ?? "";
    if (srcNow && captchaSrcAtStart && srcNow !== captchaSrcAtStart) {
      // A fresh captcha means the old attempt was refused — nothing sent,
      // and the start-time image no longer matches the page.
      return {
        accepted: false,
        otpSent: false,
        captchaStale: true,
        reason:
          "captcha rejected — the site issued a new captcha (start again)",
      };
    }
    if (OTP_ACCEPTED.test(text)) {
      return { accepted: true, otpSent: true };
    }
    if (CAPTCHA_REJECTED.test(text)) {
      return { accepted: false, otpSent: false, reason: "captcha rejected" };
    }
    // No dialog, no banner, no DOM change: honest uncertainty, no invented
    // verdict (this arm mislabeled EVERY submit before dialog capture).
    return {
      accepted: false,
      reason:
        "captcha outcome unknown (the site gave no answer — no dialog, no banner, no page change)",
    };
  }
}
