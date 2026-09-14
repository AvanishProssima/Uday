// Env-driven configuration. Fail loud at boot when a required value is
// missing (the init_db lesson: a sidecar that boots half-configured turns
// into a crash loop at first use instead of at deploy).
//
// GEN11 deviation (recorded): the repo's shared config module is
// front-workspace-scoped; this standalone workspace keeps an injected-env,
// fail-loud loader with the same guarantees instead of a cross-workspace
// dependency.

export type Config = {
  port: number;
  browserlessBaseUrl: string;
  browserlessApiKey: string;
  proxyCountry: string;
  // Per-connection budget. The Browserless plan caps sessions at 120,000ms;
  // stay under it so server-side kills never race our own timeouts.
  sessionTimeoutMs: number;
  handshakeTimeoutMs: number;
};

const SESSION_TIMEOUT_MAX_MS = 120_000;

// Returns null only when the variable is ABSENT (caller applies the
// documented default). A present-but-malformed value throws: "5000abc" for
// a timeout must fail boot, never silently become the default (which would
// bypass the session-cap guard below).
function intEnv(name: string, env: NodeJS.ProcessEnv): number | null {
  const raw = env[name];
  if (raw === undefined || raw === "") {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    throw new Error(`config: ${name} must be an integer, got: ${raw}`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = env.BROWSERLESS_API_KEY ?? "";
  if (!apiKey) {
    throw new Error(
      "config: BROWSERLESS_API_KEY is required (task-def secret BROWSERLESS_API_KEY)"
    );
  }

  const sessionTimeoutMs =
    intEnv("BROWSERLESS_SESSION_TIMEOUT_MS", env) ?? 105_000;
  if (sessionTimeoutMs < 1 || sessionTimeoutMs > SESSION_TIMEOUT_MAX_MS) {
    throw new Error(
      `config: BROWSERLESS_SESSION_TIMEOUT_MS must be between 1 and ${SESSION_TIMEOUT_MAX_MS} (plan cap), got ${sessionTimeoutMs}`
    );
  }

  return {
    port: intEnv("PORT", env) ?? 3010,
    browserlessBaseUrl: (
      env.BROWSERLESS_BASE_URL ?? "https://production-sfo.browserless.io"
    ).replace(/\/$/, ""),
    browserlessApiKey: apiKey,
    proxyCountry: env.BROWSERLESS_PROXY_COUNTRY ?? "in",
    sessionTimeoutMs,
    handshakeTimeoutMs:
      intEnv("BROWSERLESS_HANDSHAKE_TIMEOUT_MS", env) ?? 30_000,
  };
}
