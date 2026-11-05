const STATIC_ALLOWED_ORIGINS = [
  // Front edge.
  "https://uday.prossimatech.com",
  "https://uday.prossimatech.com",
  // Marketing edge.
  "https://uday.prossimatech.com",
  // Front extension.
  "https://uday.prossimatech.com",
  // Chrome extension.
  "chrome-extension://okjldflokifdjecnhbmkdanjjbnmlihg",
  "chrome-extension://fnkfcndbgingjcbdhaofkcnhcjpljhdn",
  // Documentation website.
  "https://uday.prossimatech.com",
  // Microsoft Power Automate.
  "https://make.powerautomate.com",
  "https://uday.prossimatech.com",
  // Poke SPA (backoffice).
  "https://uday.prossimatech.com",
  // Main app (front-spa).
  "https://uday.prossimatech.com",
  // Next.js server (landing page, OAuth, API routes).
  "https://uday.prossimatech.com",
  "https://uday.prossimatech.com",
  // Marketing edge (standalone marketing Next.js app).
  "https://uday.prossimatech.com",
  // Prossima production SPA (Hostinger static hosting; API on
  // api.prossimatech.com - same registrable domain, so the SameSite=Lax
  // session cookie flows). uday.prossimatech.com is the app hostname since
  // the 2026-09-19 rename; app.prossimatech.com + www.app stay allowed
  // until the old Hostinger website is retired (transition overlap).
  "https://uday.prossimatech.com",
  "https://app.prossimatech.com",
  "https://www.app.prossimatech.com",
] as const;

const ALLOWED_ORIGIN_PATTERNS = [
  // Zendesk domains
  new RegExp("^https://.+\\.zendesk\\.com$"),
  // Staging apps - allow all builds from *.uday.prossimatech.com .
  new RegExp("^https://.*\\.preview\\.uday\\.prossimatech\\.com$"),
  // Firefox Internal UUID is not stable, allow all moz-extension origins.
  new RegExp("^moz-extension://"),
] as const;

type StaticAllowedOriginType = (typeof STATIC_ALLOWED_ORIGINS)[number];

export function isAllowedOrigin(origin: string): boolean {
  return (
    STATIC_ALLOWED_ORIGINS.includes(origin as StaticAllowedOriginType) ||
    ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin))
  );
}

export const ALLOWED_HEADERS = [
  "authorization",
  "content-type",
  "mcp-protocol-version",
  "mcp-session-id",
  "x-commit-hash",
  "x-uday-extension-version",
  "x-build-date",
  "x-hackerone-research",
  "x-request-origin",
  // Marketing site (academy quiz/progress endpoints).
  "x-academy-browser-id",
  "x-csrf-token",
  // Datadog RUM tracing headers (injected automatically by the browser SDK).
  "traceparent",
  "tracestate",
  "x-datadog-origin",
  "x-datadog-parent-id",
  "x-datadog-sampling-priority",
  "x-datadog-trace-id",
] as const;
type AllowedHeaderType = (typeof ALLOWED_HEADERS)[number];

export function isAllowedHeader(header: string): header is AllowedHeaderType {
  return ALLOWED_HEADERS.includes(header as AllowedHeaderType);
}
