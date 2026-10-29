import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Single-operator session auth (ticket #9's MVP): the login form presents
 * OPERATOR_TOKEN; the session cookie carries HMAC-SHA256(token, domain label)
 * — stateless across restarts, unverifiable without the token, and never the
 * token itself. Replaced by proper auth when multi-user lands.
 */

const COOKIE_NAME = "prag_session";
const SESSION_DOMAIN_LABEL = "prag-operator-ui-v1";

export function sessionCookieValue(operatorToken: string): string {
  return createHmac("sha256", operatorToken)
    .update(SESSION_DOMAIN_LABEL)
    .digest("hex");
}

export function sessionCookieHeader(operatorToken: string): string {
  return `${COOKIE_NAME}=${sessionCookieValue(operatorToken)}; Path=/; HttpOnly; SameSite=Lax`;
}

export function parseCookies(
  cookieHeader: string | undefined
): Map<string, string> {
  const cookies = new Map<string, string>();
  if (cookieHeader === undefined) {
    return cookies;
  }
  for (const pair of cookieHeader.split(";")) {
    const eq = pair.indexOf("=");
    if (eq === -1) {
      continue;
    }
    cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
  return cookies;
}

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function hasValidSession(
  cookieHeader: string | undefined,
  operatorToken: string
): boolean {
  if (operatorToken === "") {
    // Deny-all: an unconfigured token means nobody can hold a session.
    return false;
  }
  const cookies = parseCookies(cookieHeader);
  const presented = cookies.get(COOKIE_NAME);
  if (presented === undefined) {
    return false;
  }
  return safeEquals(presented, sessionCookieValue(operatorToken));
}

export function loginMatches(
  presentedToken: string,
  operatorToken: string
): boolean {
  if (operatorToken === "") {
    return false;
  }
  return safeEquals(presentedToken, operatorToken);
}
