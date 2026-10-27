/**
 * The app logger (CODING_RULES [GEN8]): all logging goes through one pino
 * instance — never console.log. The instance is created lazily so importing
 * this module has no environment-reading side effect, and Fastify runs on the
 * same instance (`loggerInstance`), so request logs and app logs are one
 * stream.
 */
import pino from "pino";

import { getConfig } from "./config.js";

let instance: pino.Logger | null = null;

export function appLogger(): pino.Logger {
  instance ??= pino({ level: getConfig().logLevel });
  return instance;
}
