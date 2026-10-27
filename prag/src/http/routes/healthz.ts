import type { FastifyInstance } from "fastify";

import type { PragConfig } from "../../config.js";

export function registerHealthzRoute(
  app: FastifyInstance,
  config: PragConfig
): void {
  app.get("/healthz", async () => {
    return { status: "ok", app: "prag", version: config.appVersion };
  });
}
