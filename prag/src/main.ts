import { normalizeError } from "./shared/errors.js";
import { getConfig } from "./config.js";
import { buildApp } from "./http/app.js";
import { appLogger } from "./logger.js";

async function main(): Promise<void> {
  const config = getConfig();
  const app = buildApp(config);
  const log = appLogger();

  const shutdown = async (): Promise<void> => {
    await app.close();
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void shutdown().catch((err: unknown) => {
        log.error({ err: normalizeError(err) }, "error during shutdown");
      });
    });
  }

  await app.listen({ port: config.port, host: config.host });
  log.info({ port: config.port, host: config.host }, "prag app listening");
}

void main();
