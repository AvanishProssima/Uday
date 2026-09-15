// The browser driver seam. Everything browser-specific lives behind
// BrowserDriver so the HTTP layer and the login state machine are testable
// against a fake driver with no browser and no network.

export type HandshakeResult =
  | { ok: true; userAgent: string }
  | { ok: false; error: string };

/**
 * A JS dialog (alert/confirm/prompt) the page raised while we drove it.
 * Calibration on IREPS (2026-09-15): sites report form outcomes ONLY
 * through alert() — the DOM stays byte-identical — so these events are
 * first-class login evidence, not a curiosity.
 */
export interface DialogEvent {
  type: string;
  message: string;
}

/**
 * A scripted, minimal page surface. Growing as the login adapters need it —
 * deliberately NOT the full Playwright Page: adapters that only see this
 * interface stay testable against the fake driver.
 */
export interface PageHandle {
  url(): Promise<string>;
  title(): Promise<string>;
  goto(url: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  click(selector: string): Promise<void>;
  getAttribute(selector: string, name: string): Promise<string | null>;
  isVisible(selector: string): Promise<boolean>;
  /** The page's rendered text — used for outcome heuristics, never secrets. */
  text(): Promise<string>;
  /** In-page JS (the DOM-click pattern for pages with duplicate controls). */
  evaluate<T>(script: string): Promise<T>;
  /** Returns and CLEARS the dialogs raised since the last drain. Drivers
   * auto-accept dialogs as they appear (a user clicking OK) and record
   * them here; without a handler the browser dismisses them silently and
   * the site's answer is lost forever. */
  drainDialogs(): Promise<DialogEvent[]>;
  /** Viewport screenshot as PNG bytes (fullPage deliberately NOT exposed —
   * giant screenshots blow up model context). */
  screenshot(): Promise<Buffer>;
  waitFor(ms: number): Promise<void>;
}

/** A captured browser session state (Playwright storageState shape). */
export interface SessionState {
  cookies: Array<Record<string, unknown>>;
  origins?: Array<Record<string, unknown>>;
}

export interface BrowserDriver {
  /**
   * Opens one short browser session, proves it is usable (a page that can
   * evaluate), and closes it. Returns a redacted error, never a thrown one,
   * so /status can report degraded without an alarm-worthy stack.
   */
  handshake(): Promise<HandshakeResult>;

  /**
   * Runs fn with a fresh page, optionally hydrated from a captured state.
   * `capture` snapshots the session state mid-run (call it right after the
   * interesting navigation, before close). The session is ALWAYS closed.
   */
  withSession<T>(
    fn: (
      page: PageHandle,
      capture: () => Promise<SessionState | null>
    ) => Promise<T>,
    opts?: { storageState?: SessionState | null }
  ): Promise<T>;
}

/** Tokens must never reach logs or API responses — redact on every path
 * out, in both plain and URL-encoded forms (WSS endpoints carry the token
 * percent-encoded inside the query string). */
export function redactToken(token: string, text: string): string {
  let out = text.split(token).join("[redacted]");
  const encoded = encodeURIComponent(token);
  if (encoded !== token) {
    out = out.split(encoded).join("[redacted]");
  }
  return out;
}

export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
