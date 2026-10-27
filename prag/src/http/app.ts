import type { Pool } from "pg";
import Fastify from "fastify";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";

import { getPool } from "../db/pool.js";
import type { PragConfig } from "../config.js";
import { appLogger } from "../logger.js";
import { registerActionsRoute } from "./routes/actions.js";
import { registerHealthzRoute } from "./routes/healthz.js";
import { registerMasterRoute } from "./routes/master.js";

export type AppDeps = {
  pool: Pool;
};

export function buildApp(
  config: PragConfig,
  deps: AppDeps = { pool: getPool() }
): FastifyInstance {
  // Pinning the pino instance to FastifyBaseLogger keeps Fastify's Logger
  // generic at its default, so the instance keeps the shared FastifyInstance
  // shape every route helper takes.
  const logger: FastifyBaseLogger = appLogger();
  const app = Fastify({ loggerInstance: logger });
  registerHealthzRoute(app, config);
  registerActionsRoute(app, deps.pool);
  registerMasterRoute(app, deps.pool);
  return app;
}
