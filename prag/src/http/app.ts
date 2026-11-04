import type { Pool } from "pg";
import Fastify from "fastify";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";

import { getPool } from "../db/pool.js";
import type { PragConfig } from "../config.js";
import { appLogger } from "../logger.js";
import { registerActionsRoute } from "./routes/actions.js";
import { registerDocumentsRoute } from "./routes/documents.js";
import { registerHealthzRoute } from "./routes/healthz.js";
import { registerMasterRoute } from "./routes/master.js";
import { registerProjectsRoute } from "./routes/projects.js";
import { registerRequirementsRoute } from "./routes/requirements.js";
import { registerWebRoute } from "./routes/web.js";
import { LocalDiskStorage } from "../storage/local_disk.js";
import type { StorageAdapter } from "../storage/adapter.js";

export type AppDeps = {
  pool: Pool;
  storage?: StorageAdapter;
};

export function buildApp(
  config: PragConfig,
  deps: AppDeps = { pool: getPool() }
): FastifyInstance {
  const storage = deps.storage ?? new LocalDiskStorage(config.storageRoot);
  // Pinning the pino instance to FastifyBaseLogger keeps Fastify's Logger
  // generic at its default, so the instance keeps the shared FastifyInstance
  // shape every route helper takes.
  const logger: FastifyBaseLogger = appLogger();
  const app = Fastify({ loggerInstance: logger });
  registerHealthzRoute(app, config);
  registerActionsRoute(app, deps.pool);
  registerMasterRoute(app, deps.pool);
  registerDocumentsRoute(app, deps.pool, storage);
  registerProjectsRoute(app, deps.pool, () => config.llm);
  registerRequirementsRoute(app, deps.pool);
  registerWebRoute(app, deps.pool, config);
  return app;
}
