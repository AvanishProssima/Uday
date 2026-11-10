import { EnvironmentConfig } from "@app/types/shared/utils/config";

const config = {
  getUpsertQueueBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_UPSERT_QUEUE_BUCKET");
  },
  getServiceAccount: (): string => {
    return EnvironmentConfig.getEnvVariable("SERVICE_ACCOUNT");
  },
};

export default config;
