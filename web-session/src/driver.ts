// The browser driver seam. Everything browser-specific lives behind
// BrowserDriver so the HTTP layer (and, from #207 on, the login state
// machine) is testable against a fake driver with no browser and no
// network — the acceptance criterion of #205.

export type HandshakeResult =
  | { ok: true; userAgent: string }
  | { ok: false; error: string };

export interface BrowserDriver {
  /**
   * Opens one short browser session, proves it is usable (a page that can
   * evaluate), and closes it. Returns a redacted error, never a thrown one,
   * so /status can report degraded without an alarm-worthy stack.
   */
  handshake(): Promise<HandshakeResult>;
}

/**
 * Tokens must never reach logs or API responses — redact on every path out.
 * Also covers the percent-encoded form: the token rides the WSS URL query,
 * and an echoed URL may carry it encoded (encodeURIComponent form) if the
 * key ever contains encodable characters.
 */
export function redactToken(token: string, text: string): string {
  let redacted = text.split(token).join("[redacted]");
  const encoded = encodeURIComponent(token);
  if (encoded !== token) {
    redacted = redacted.split(encoded).join("[redacted]");
  }
  return redacted;
}

export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
