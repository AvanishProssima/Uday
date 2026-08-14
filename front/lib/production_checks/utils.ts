import { FRONT_DB_SSL } from "@app/lib/api/database";
import config from "@app/lib/production_checks/config";
import { Sequelize } from "sequelize";

// Shared Sequelize options for the production_checks pools. SSL is env-gated
// via `FRONT_DB_SSL` (default = encrypt, no CA verify = sslmode=require, for
// Amazon RDS; `DB_SSL=disable` omits the ssl key for local Docker dev).
const POOL_OPTIONS = {
  logging: false as const,
  dialectOptions: { ssl: FRONT_DB_SSL },
};

// Variables to hold the singleton instances.
let connectorsReplicaDbInstance: Sequelize | null = null;
let connectorsPrimaryDbInstance: Sequelize | null = null;
let coreReplicaDbInstance: Sequelize | null = null;
let corePrimaryDbInstance: Sequelize | null = null;
let frontReplicaDbInstance: Sequelize | null = null;
let frontPrimaryDbInstance: Sequelize | null = null;

export function getConnectorsReplicaDbConnection() {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  if (!connectorsReplicaDbInstance) {
    connectorsReplicaDbInstance = new Sequelize(
      config.getConnectorsDatabaseReadReplicaUri(),
      POOL_OPTIONS
    );
  }

  return connectorsReplicaDbInstance;
}

export function getCoreReplicaDbConnection() {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  if (!coreReplicaDbInstance) {
    coreReplicaDbInstance = new Sequelize(
      config.getCoreDatabaseReadReplicaUri(),
      POOL_OPTIONS
    );
  }

  return coreReplicaDbInstance;
}

export function getFrontReplicaDbConnection() {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  if (!frontReplicaDbInstance) {
    frontReplicaDbInstance = new Sequelize(
      config.getFrontDatabaseReadReplicaUri(),
      POOL_OPTIONS
    );
  }

  return frontReplicaDbInstance;
}

export function getConnectorsPrimaryDbConnection() {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  if (!connectorsPrimaryDbInstance) {
    connectorsPrimaryDbInstance = new Sequelize(
      config.getConnectorsDatabasePrimaryUri(),
      POOL_OPTIONS
    );
  }

  return connectorsPrimaryDbInstance;
}

export function getCorePrimaryDbConnection() {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  if (!corePrimaryDbInstance) {
    corePrimaryDbInstance = new Sequelize(
      config.getCoreDatabasePrimaryUri(),
      POOL_OPTIONS
    );
  }

  return corePrimaryDbInstance;
}

export function getFrontPrimaryDbConnection() {
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
  if (!frontPrimaryDbInstance) {
    frontPrimaryDbInstance = new Sequelize(
      config.getFrontDatabasePrimaryUri(),
      POOL_OPTIONS
    );
  }

  return frontPrimaryDbInstance;
}
