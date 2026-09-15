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
  // The registered mobile for sites whose login needs one (IREPS). Optional
  // at boot: the site is simply not login-configured until it is set.
  irepsLoginMobile: string;
  // How long a live login page stays open between login_start and the
  // captcha submit — the human-read window. Must stay under the session cap.
  captchaWindowMs: number;
};

const SESSION_TIMEOUT_MAX_MS = 120_000;

function intEnv(name: string, env: NodeJS.ProcessEnv): number | null {
  const raw = env[name];
  if (raw === undefined || raw === "") {
    return null;
  }
  // Number + isInteger (not parseInt): a PRESENT-but-malformed value like
  // "5000abc" must fail boot loudly, never silently become the default —
  // the default path would bypass the session-cap guard (#205 round-2).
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

  const captchaWindowMs = intEnv("CAPTCHA_WINDOW_MS", env) ?? 95_000;
  if (captchaWindowMs < 5_000 || captchaWindowMs > sessionTimeoutMs) {
    throw new Error(
      `config: CAPTCHA_WINDOW_MS must be between 5000 and the session budget (${sessionTimeoutMs}), got ${captchaWindowMs}`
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
    irepsLoginMobile: (env.IREPS_LOGIN_MOBILE ?? "").trim(),
    captchaWindowMs,
  };
}
