import config from "@app/lib/api/config";
import { isDevelopment } from "@app/types/shared/env";

/** Flip to disable OAuth proxying in dev (e.g. native MCP clients → AuthKit direct). */
const MCP_OAUTH_PROXY_ENABLED = true;

/**
 * Whether MCP OAuth metadata/token/registration should be proxied through the
 * Uday MCP host. Enabled in development only; never active in production.
 * Toggle via `MCP_OAUTH_PROXY_ENABLED` in this file.
 */
export function shouldUseProxy(): boolean {
  return isDevelopment() && MCP_OAUTH_PROXY_ENABLED;
}

/**
 * AuthKit Connect domain for MCP OAuth (e.g. `your-env.authkit.app`).
 *
 * This is NOT the same as `WORKOS_ISSUER_URL` / `uday.prossimatech.com`, which is
 * Uday's WorkOS API hostname used for SDK calls and SSO session JWT issuer.
 * Connect OAuth metadata and JWKS live on the AuthKit domain — find it in the
 * WorkOS dashboard under Connect → Configuration.
 */
export function getWorkOSAuthKitDomain(): string {
  return normalizeOAuthUrl(config.getWorkOSAuthKitDomain().trim());
}

/** Canonical form for comparing OAuth resource/issuer URLs (RFC 8707). */
export function normalizeOAuthUrl(url: string): string {
  const withScheme =
    url.startsWith("http://") || url.startsWith("https://")
      ? url
      : `https://${url}`;
  const parsed = new URL(withScheme);
  parsed.hash = "";
  parsed.search = "";
  const pathname = parsed.pathname.replace(/\/$/, "");
  return pathname ? `${parsed.origin}${pathname}` : parsed.origin;
}

export function getMcpResourceServerUrl(): string {
  // The resource-server URL is where MCP clients fetch
  // /.well-known/oauth-protected-resource and /mcp from — the API origin
  // (front-api serves both route families). The historical production
  // branch used the client-facing (SPA) origin, relying on uday.prossimatech.com's
  // ingress redirecting /mcp to the API; this SPA/API split has no such
  // redirect and the SPA edge serves index.html for these paths, so MCP
  // clients got HTML instead of OAuth metadata (2026-08-22 audit F6).
  // Same value as getMcpResourceServerUrlForClient — one origin, both
  // audiences. Dev is no longer special-cased: it already lacked the
  // ingress redirect and resolves the same way via NEXT_PUBLIC_UDAY_API_URL.
  // Normalize the base first so a trailing slash in the env var cannot
  // produce a //mcp path.
  return `${normalizeOAuthUrl(config.getApiBaseUrl().trim())}/mcp`;
}

/** MCP server URL safe to display in client UI (uses public API base URL). */
export function getMcpResourceServerUrlForClient(): string {
  // Same URL the OAuth metadata advertises — delegated, not recomputed, so
  // the two can never diverge (e.g. on a base URL with a trailing slash).
  return getMcpResourceServerUrl();
}

/** MCP host origin for OAuth AS metadata discovery (proxied by front-api). */
export function getMcpAuthorizationServerUrl(): string {
  return normalizeOAuthUrl(new URL(getMcpResourceServerUrl()).origin);
}

export function getMcpAuthorizationServers(): string[] {
  return shouldUseProxy()
    ? [getMcpAuthorizationServerUrl()]
    : [getWorkOSAuthKitDomain()];
}

export function getWorkOSAuthKitOAuthTokenUrl(): string {
  return `${getWorkOSAuthKitDomain()}/oauth2/token`;
}

export function getWorkOSAuthKitOAuthRegistrationUrl(): string {
  return `${getWorkOSAuthKitDomain()}/oauth2/register`;
}

export function getMcpResourceMetadataUrl(resourceServerUrl: string): URL {
  const url = new URL(resourceServerUrl);
  return new URL(
    `/.well-known/oauth-protected-resource${url.pathname.replace(/\/$/, "")}`,
    url.origin
  );
}

export function getMcpProtectedResourcePath(resourceServerUrl: string): string {
  const pathname = new URL(resourceServerUrl).pathname.replace(/\/$/, "");
  return `/.well-known/oauth-protected-resource${pathname}`;
}
