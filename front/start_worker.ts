import config from "@app/lib/api/config";
import { runAndReportEnvChecks } from "@app/lib/api/env_check";
import logger from "@app/logger/logger";
import type { WorkerName } from "@app/temporal/worker_registry";
import {
  ALL_WORKERS,
  ALL_WORKERS_BUT_RELOCATION,
  workerFunctions,
} from "@app/temporal/worker_registry";
import {
  defaultWorkerSleep,
  runWorkerWithRestart,
} from "@app/temporal/worker_supervision";
import { setupGlobalErrorHandler } from "@app/types/shared/utils/global_error_handler";
import type { Logger, LogLevel } from "@temporalio/common/lib/logger";
import { Runtime } from "@temporalio/worker/lib/runtime";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";

setupGlobalErrorHandler(logger);

// Boot-time env validation BEFORE any worker spawns (audit O7/W2-2: the
// workers ran no env-check at all — the exact class that produced the
// #92-#99 hotfix era). In prod a critical failure exits(1) inside
// runAndReportEnvChecks so the orchestrator surfaces the bad task loudly;
// dev warns and continues.
runAndReportEnvChecks();

const pinoAdapter: Logger = {
  log: (level: LogLevel, msg: string, meta: object) =>
    ({
      TRACE: logger.trace,
      DEBUG: logger.debug,
      INFO: logger.info,
      WARN: logger.warn,
      ERROR: logger.error,
    })[level](meta ?? {}, msg),
  info: (msg: string, meta: object) => logger.info(meta ?? {}, msg),
  warn: (msg: string, meta: object) => logger.warn(meta ?? {}, msg),
  error: (msg: string, meta: object) => logger.error(meta ?? {}, msg),
  debug: (msg: string, meta: object) => logger.debug(meta ?? {}, msg),
  trace: (msg: string, meta: object) => logger.trace(meta ?? {}, msg),
};

// Install once per process — before creating Worker/Client. The metrics
// exporter is opt-in via WORKER_METRICS_OTEL_URL: with no endpoint
// configured, telemetryOptions is omitted entirely rather than pointing at
// an unreachable agent (the old hard-coded k8s Datadog name produced a
// dead exporter erroring per-scrape in ECS).
const metricsOtelUrl = config.getOptionalWorkerMetricsOtelUrl();

Runtime.install({
  logger: pinoAdapter,
  ...(metricsOtelUrl
    ? {
        telemetryOptions: {
          metrics: {
            otel: { url: metricsOtelUrl },
          },
        },
      }
    : {}),
});

async function runWorkers(workers: WorkerName[]) {
  for (const worker of workers) {
    void runWorkerWithRestart(worker, {
      runWorker: workerFunctions[worker],
      sleep: defaultWorkerSleep,
    });
  }
}

yargs(hideBin(process.argv))
  .option("workers", {
    alias: "w",
    type: "array",
    choices: ALL_WORKERS,
    default: ALL_WORKERS_BUT_RELOCATION,
    demandOption: true,
    description: "Choose one or multiple workers to run.",
  })
  .help()
  .alias("help", "h")
  .parseAsync()
  .then(async (args) => runWorkers(args.workers as WorkerName[]))
  .catch((err) => {
    logger.error({ error: err }, "Error running workers");
    process.exit(1);
  });
