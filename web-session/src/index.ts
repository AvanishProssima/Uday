import { createIrepsAdapter } from "./adapters.js";
import { createBrowserlessDriver } from "./browserless_driver.js";
import { loadConfig } from "./config.js";
import { redactToken } from "./driver.js";
import { LoginRelay } from "./login.js";
import { log, logError } from "./logger.js";
import { createAppServer } from "./server.js";

const cfg = loadConfig();

const relays = new Map<string, LoginRelay>();
if (cfg.irepsLoginMobile) {
  const relay = new LoginRelay({
    driver: createBrowserlessDriver(cfg),
    site: "ireps",
    adapter: createIrepsAdapter(cfg.irepsLoginMobile),
    captchaWindowMs: cfg.captchaWindowMs,
  });
  relays.set("ireps", relay);
} else {
  // Not an error: the site is simply not login-configured until the
  // operator sets IREPS_LOGIN_MOBILE (the #209 wiring step).
  log({ msg: "ireps login adapter disabled: IREPS_LOGIN_MOBILE not set" });
}

const server = createAppServer(createBrowserlessDriver(cfg), relays);

server.listen(cfg.port, () => {
  // Localhost log only: config carries the Browserless token.
  log({
    msg: "web-session sidecar listening",
    port: cfg.port,
    browserless: cfg.browserlessBaseUrl,
    proxyCountry: cfg.proxyCountry,
    sessionTimeoutMs: cfg.sessionTimeoutMs,
    captchaWindowMs: cfg.captchaWindowMs,
    sites: [...relays.keys()],
  });
});

const shutdown = (signal: string) => {
  log({ msg: "shutting down", signal });
  server.close(() => process.exit(0));
  // In-flight handshakes get a grace period, then we exit regardless.
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("uncaughtException", (error) => {
  // Redacted: any error may echo the WSS URL (token in the query string).
  logError({
    msg: "uncaughtException",
    error: redactToken(cfg.browserlessApiKey, String(error)),
  });
  process.exit(1);
});
