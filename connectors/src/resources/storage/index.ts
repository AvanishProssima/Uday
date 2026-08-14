import { dbConfig } from "@connectors/resources/storage/config";
import { EnvironmentConfig, isDevelopment } from "@connectors/types";
import { getStatsDClient } from "@connectors/types/shared/statsd";
import assert from "assert";
import { Sequelize } from "sequelize";

// Directly require 'pg' here to make sure we are using the same version of the
// package as the one used by pg package.
// The doc recommends doing this : https://github.com/brianc/node-pg-types?tab=readme-ov-file#use

const types = require("pg").types;

const acquireAttempts = new WeakMap();

const { DB_LOGGING_ENABLED = false } = process.env;

// Sequelize SSL options for the connectors DB pool. Env-gated via `DB_SSL`:
// enabled by default (sslmode=require, no CA verify — for Amazon RDS), but set
// to `disable` for local Docker dev, whose postgres has `ssl = off`. Node's `pg`
// fails hard ("The server does not support SSL connections") when `ssl.require`
// is set against a no-SSL server, so we must omit the key entirely there.
// Mirrors front's `FRONT_DB_SSL` gate and core's `CORE_DB_TLS`.
const CONNECTORS_DB_SSL:
  | { require: true; rejectUnauthorized: boolean }
  | undefined = (() => {
  const mode = EnvironmentConfig.getOptionalEnvVariable("DB_SSL");
  if (mode?.toLowerCase() === "disable") {
    return undefined;
  }
  return { require: true, rejectUnauthorized: false };
})();

function sequelizeLogger(message: string) {
  console.log(message.replace("Executing (default): ", ""));
}

// Parse PostgreSQL BIGINT (INT8) values into JavaScript numbers, but only if they
// fall within JavaScript's safe integer range (-(2^53 - 1) to 2^53 - 1). This
// prevents silent precision loss when handling large integers from the database.
// Throws an assertion error if a BIGINT value exceeds JavaScript's safe integer
// limits.
types.setTypeParser(types.builtins.INT8, function (val: unknown) {
  assert(
    Number.isSafeInteger(Number(val)),
    `Found a value stored as a BIGINT that is not a safe integer: ${val}`
  );
  return Number(val);
});

const statsDClient = getStatsDClient();
const CONNECTION_ACQUISITION_THRESHOLD_MS = 100;

export const connectorsSequelize = new Sequelize(
  dbConfig.getRequiredDatabaseURI(),
  {
    pool: {
      // Default is 5.
      max: isDevelopment() ? 5 : 8,
    },
    // Require SSL (encrypted transport, no CA verify — sslmode=require
    // equivalent) so this connects to Amazon RDS. Env-gated via `DB_SSL=disable`
    // for local Docker dev (no-SSL postgres); see `CONNECTORS_DB_SSL` above.
    // Pair with ?sslmode=require in the DSN so psql-based migrations also encrypt.
    dialectOptions: {
      ssl: CONNECTORS_DB_SSL,
    },
    logging: isDevelopment() && DB_LOGGING_ENABLED ? sequelizeLogger : false,
    hooks: {
      beforePoolAcquire: (options) => {
        acquireAttempts.set(options, Date.now());
      },
      afterPoolAcquire: (connection, options) => {
        const elapsedTime = Date.now() - acquireAttempts.get(options);
        if (elapsedTime > CONNECTION_ACQUISITION_THRESHOLD_MS) {
          statsDClient.distribution(
            "sequelize.connection_acquisition.duration",
            elapsedTime
          );
        }
      },
    },
  }
);
