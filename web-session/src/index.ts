import { createBrowserlessDriver } from "./browserless_driver.js";
import { loadConfig } from "./config.js";
import { redactToken } from "./driver.js";
import { log, logError } from "./logger.js";
import { createAppServer } from "./server.js";

const cfg = loadConfig();
// Every error path out of the process is filtered through this — a stack
// or message echoing the WSS URL (token in its query) must land redacted.
const redact = (text: string) => redactToken(cfg.browserlessApiKey, text);
const server = createAppServer(createBrowserlessDriver(cfg), redact);

server.listen(cfg.port, () => {
  // Localhost log only: config carries the Browserless token.
  log({
    msg: "web-session sidecar listening",
    port: cfg.port,
    browserless: cfg.browserlessBaseUrl,
    proxyCountry: cfg.proxyCountry,
    sessionTimeoutMs: cfg.sessionTimeoutMs,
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
  logError({
    msg: "uncaughtException",
    error: redact(error instanceof Error ? error.message : String(error)),
  });
  process.exit(1);
});
